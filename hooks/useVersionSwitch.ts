import { useCallback, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AppSettings, VersionInfo } from '../types';
import type { LocalComfyVersion } from './useLocalVersion';
import { errorMessage } from '../services/errorText';
import type { AddLog } from './useLogs';
import type { Notify, Translate } from './types';

export interface VersionSwitchOptions {
    settings: AppSettings;
    addLog: AddLog;
    notify: Notify;
    t: Translate;
    setCurrentVersionId: Dispatch<SetStateAction<string>>;
    setLocalComfyVersion: Dispatch<SetStateAction<LocalComfyVersion>>;
}

/**
 * Switching the ComfyUI checkout to another commit/tag: validates the target
 * ref before it reaches git, fetches only when the commit is missing locally,
 * then refreshes the reported version and syncs dependencies in the background.
 */
export function useVersionSwitch({
    settings,
    addLog,
    notify,
    t,
    setCurrentVersionId,
    setLocalComfyVersion
}: VersionSwitchOptions) {
    const [isUpdating, setIsUpdating] = useState(false);
    // Ref guard keeps handleVersionUpdate stable, so the version list rows are
    // not re-rendered on every unrelated state change.
    const updatingRef = useRef(false);

    const handleVersionUpdate = useCallback(
        async (version: VersionInfo) => {
            if (updatingRef.current) return;
            updatingRef.current = true;
            setIsUpdating(true);
            // The page stays put: the switch reports itself through the log and the
            // notice, so the user does not lose the version list they picked from.

            try {
                addLog(t('app.switchPreparing', { version: version.id }), 'system');

                if (window.electronAPI) {
                    // Use the full hash when available: a short hash from a different
                    // remote may not exist in this checkout at all.
                    const target = (version.fullId || version.id).trim();
                    // `target` is interpolated into `git checkout/cat-file/fetch ${target}`.
                    // A commit hash is hex and a tag/branch is a plain ref, but the value
                    // ultimately comes from the GitHub API (`target_commitish`), so a
                    // space or leading dash would inject extra git arguments. Reject it.
                    if (!/^[0-9a-fA-F]{4,40}$/.test(target) && !/^[\w][\w.\-\/]*$/.test(target)) {
                        throw new Error(t('app.switchCommitUnknown', { version: version.id }));
                    }

                    // The version list refresh already fetched the remote. A blanket
                    // `fetch origin --tags` costs ~30s on mirrors and stalls the whole
                    // switch, so only fetch when the target commit is really missing.
                    let commitExists = false;
                    try {
                        await window.electronAPI.gitCommand(`cat-file -e ${target}^{commit}`, settings);
                        commitExists = true;
                    } catch (_error) {
                        addLog(t('app.switchCommitMissing', { version: version.id }), 'info');
                        try {
                            await window.electronAPI.gitCommand(`fetch origin ${target}`, settings);
                        } catch (_fetchError) {
                            // Some servers refuse requests for unadvertised objects; fall back
                            // to the full tag fetch in that case.
                            await window.electronAPI.gitCommand('fetch origin --tags', settings);
                        }
                        try {
                            await window.electronAPI.gitCommand(`cat-file -e ${target}^{commit}`, settings);
                            commitExists = true;
                        } catch (_stillMissing) {
                            /* reported below */
                        }
                    }
                    if (!commitExists) {
                        throw new Error(t('app.switchCommitUnknown', { version: version.id }));
                    }

                    addLog(t('app.switchCheckout', { target }), 'info');
                    await window.electronAPI.gitCommand(`checkout ${target}`, settings);

                    addLog(t('app.switchDone'), 'system');

                    // Re-fetch local version info after checkout
                    try {
                        // Get short hash
                        const shortHashResult = await window.electronAPI.gitCommand(
                            'rev-parse --short HEAD',
                            settings
                        );
                        const shortHash = shortHashResult?.trim() || version.id;

                        // Get full hash
                        const fullHashResult = await window.electronAPI.gitCommand(
                            'rev-parse HEAD',
                            settings
                        );
                        const fullHash = fullHashResult?.trim() || '';

                        // Get date
                        const dateResult = await window.electronAPI.gitCommand(
                            'log -1 --format=%ci',
                            settings
                        );
                        let formattedDate = '';
                        if (dateResult) {
                            const isoDate = dateResult.trim();
                            const date = new Date(isoDate);
                            formattedDate = date
                                .toLocaleString('zh-CN', { hour12: false })
                                .replace(/\//g, '-');
                        }

                        setCurrentVersionId(shortHash);
                        setLocalComfyVersion({
                            hash: shortHash,
                            fullHash: fullHash,
                            date: formattedDate
                        });

                        addLog(t('app.switchUpdated', { version: shortHash }), 'system');
                        notify({ text: t('app.switchNotice', { version: shortHash }), tone: 'success' });
                    } catch (error) {
                        console.error('[Version Update] Failed to refresh version info:', error);
                        setCurrentVersionId(version.id);
                    }

                    // The dependency set of the new version is the launcher's job, not
                    // the user's: sync it in the background while they carry on.
                    try {
                        const result = await window.electronAPI.runUpdateScript();
                        if (result && !result.success && result.message) {
                            addLog(t('app.depsSkipped', { message: result.message }), 'info');
                        }
                    } catch (depError) {
                        addLog(t('app.depsFailed', { message: errorMessage(depError) }), 'error');
                    }
                } else {
                    // Let the shared finally release updatingRef only after the demo
                    // switch completes, so a second click cannot re-enter mid-flight.
                    await new Promise((resolve) => setTimeout(resolve, 2000));
                    addLog(t('app.demoSwitched'), 'system');
                    setCurrentVersionId(version.id);
                }
            } catch (e) {
                const message = errorMessage(e);
                addLog(t('app.operationFailed', { message }), 'error');
                notify({ text: message, tone: 'error' });
            } finally {
                updatingRef.current = false;
                setIsUpdating(false);
            }
        },
        [addLog, settings, t, notify, setCurrentVersionId, setLocalComfyVersion]
    );

    return { isUpdating, handleVersionUpdate };
}

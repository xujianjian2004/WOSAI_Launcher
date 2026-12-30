import { useCallback, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { AppStatus, type AppSettings, type VersionInfo } from '../types';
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
    refreshKernelChannel: (targetSettings: AppSettings) => Promise<void>;
    status: AppStatus;
    stopComfy: () => Promise<boolean>;
}

/**
 * Switching the ComfyUI checkout to another commit/tag: validates the target
 * ref before it reaches git, fetches only when the commit is missing locally,
 * then refreshes the reported version and syncs dependencies. A running server
 * is stopped first so the checkout cannot race live modules and the dependency
 * sync is not refused with COMFY_RUNNING.
 */
export function useVersionSwitch({
    settings,
    addLog,
    notify,
    t,
    setCurrentVersionId,
    setLocalComfyVersion,
    refreshKernelChannel,
    status,
    stopComfy
}: VersionSwitchOptions) {
    const [isUpdating, setIsUpdating] = useState(false);
    // Ref guard keeps handleVersionUpdate stable, so the version list rows are
    // not re-rendered on every unrelated state change.
    const updatingRef = useRef(false);
    const runtimeRef = useRef({ status, stopComfy });
    runtimeRef.current = { status, stopComfy };

    const handleVersionUpdate = useCallback(
        async (version: VersionInfo) => {
            if (updatingRef.current) return;
            updatingRef.current = true;
            setIsUpdating(true);
            // The page stays put: the switch reports itself through the log and the
            // notice, so the user does not lose the version list they picked from.

            try {
                addLog(t('app.switchPreparing', { version: version.id }), 'system');

                // The dependency sync rejects COMFY_RUNNING and a live Python
                // process holds modules from the old checkout. Stop first so
                // both git checkout and requirements install can complete.
                const { status: currentStatus, stopComfy: stopCurrentComfy } = runtimeRef.current;
                if (currentStatus === AppStatus.STOPPING) {
                    throw new Error(t('app.switchStopping'));
                }
                if (currentStatus === AppStatus.RUNNING || currentStatus === AppStatus.STARTING) {
                    addLog(t('app.switchStopComfy'), 'system');
                    const stopped = await stopCurrentComfy();
                    if (!stopped) throw new Error(t('app.switchStopFailed'));
                }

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
                        // Keep the footer's version deep-link in sync with the new commit:
                        // switching between a tagged release and a dev commit changes tab.
                        await refreshKernelChannel(settings);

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
                            notify({ text: t('app.depsFailed', { message: result.message }), tone: 'error' });
                        }
                    } catch (depError) {
                        const message = errorMessage(depError);
                        addLog(t('app.depsFailed', { message }), 'error');
                        notify({ text: t('app.depsFailed', { message }), tone: 'error' });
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
        [addLog, settings, t, notify, setCurrentVersionId, setLocalComfyVersion, refreshKernelChannel]
    );

    return { isUpdating, handleVersionUpdate };
}

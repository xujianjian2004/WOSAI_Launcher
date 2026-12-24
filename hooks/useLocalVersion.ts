import { useCallback, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AppSettings } from '../types';
import { detectKernelChannel } from '../services/githubService';
import { errorMessage } from '../services/errorText';
import type { AddLog } from './useLogs';
import type { Translate } from './types';

export interface LocalComfyVersion {
    hash: string;
    fullHash: string;
    date: string;
}

export type KernelChannel = 'stable' | 'dev';

export interface LocalVersionState {
    localComfyVersion: LocalComfyVersion;
    setLocalComfyVersion: Dispatch<SetStateAction<LocalComfyVersion>>;
    currentVersionId: string;
    setCurrentVersionId: Dispatch<SetStateAction<string>>;
    /** 'stable' when HEAD sits exactly on a release tag, 'dev' otherwise. */
    kernelChannel: KernelChannel | null;
    detectLocalVersion: (targetSettings: AppSettings) => Promise<void>;
}

/** ComfyUI checkout version (hash + date + release channel) of the active environment. */
export function useLocalVersion({ addLog, t }: { addLog: AddLog; t: Translate }): LocalVersionState {
    const [currentVersionId, setCurrentVersionId] = useState('Unknown');
    const [localComfyVersion, setLocalComfyVersion] = useState<LocalComfyVersion>({
        hash: 'Loading...',
        fullHash: '',
        date: ''
    });
    const [kernelChannel, setKernelChannel] = useState<KernelChannel | null>(null);

    // ComfyUI version detection is reused by the mount effect and after an
    // environment switch, so it lives in a callback keyed on the target settings.
    const detectLocalVersion = useCallback(
        async (targetSettings: AppSettings) => {
            if (!window.electronAPI) {
                setLocalComfyVersion({ hash: 'Demo-Mode', fullHash: '', date: '2025-01-01' });
                return;
            }
            setLocalComfyVersion({ hash: 'Loading...', fullHash: '', date: '' });
            try {
                const hash = await window.electronAPI.gitCommand('rev-parse --short HEAD', targetSettings);
                const fullHash = await window.electronAPI.gitCommand('rev-parse HEAD', targetSettings);
                const dateRaw = await window.electronAPI.gitCommand('log -1 --format=%ci', targetSettings);

                const trimmedHash = hash.trim();
                const trimmedFullHash = fullHash.trim();
                let trimmedDate = dateRaw.trim();
                if (trimmedDate) {
                    try {
                        const date = new Date(trimmedDate);
                        trimmedDate = date.toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');
                    } catch (e) {
                        console.error('Date parsing error:', e);
                    }
                }

                if (trimmedHash && trimmedHash !== '') {
                    setLocalComfyVersion({
                        hash: trimmedHash,
                        fullHash: trimmedFullHash,
                        date: trimmedDate || ''
                    });
                    setCurrentVersionId(trimmedHash);
                    // Remember which version list this commit belongs to (tagged release vs
                    // dev history) so the footer hash can deep-link into the right tab.
                    void detectKernelChannel(targetSettings)
                        .then((channel) => {
                            if (channel) setKernelChannel(channel);
                        })
                        .catch((error) => {
                            console.error('[Version Detection] kernel channel failed:', error);
                        });
                } else {
                    setLocalComfyVersion({ hash: 'Unknown', fullHash: '', date: '' });
                    setCurrentVersionId('Unknown');
                }
            } catch (e: unknown) {
                console.error('[Version Detection] Error:', e);
                setLocalComfyVersion({ hash: 'Error', fullHash: '', date: '' });
                setCurrentVersionId('Error');
                addLog(t('app.versionDetectFailed', { message: errorMessage(e) }), 'error');
            }
        },
        [addLog, t]
    );

    return {
        localComfyVersion,
        setLocalComfyVersion,
        currentVersionId,
        setCurrentVersionId,
        kernelChannel,
        detectLocalVersion
    };
}

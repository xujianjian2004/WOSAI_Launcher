import { useCallback, useRef, useState } from 'react';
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
    refreshKernelChannel: (targetSettings: AppSettings) => Promise<void>;
}

/** ComfyUI checkout version (hash + date + release channel) of the active environment. */
export function useLocalVersion({ addLog, t }: { addLog: AddLog; t: Translate }): LocalVersionState {
    const [currentVersionId, setCurrentVersionId] = useState('Unknown');
    const [localComfyVersion, setLocalComfyVersion] = useState<LocalComfyVersion>({
        hash: t('common.loading'),
        fullHash: '',
        date: ''
    });
    const [kernelChannel, setKernelChannel] = useState<KernelChannel | null>(null);

    // Rapid environment switches (or a switch racing the bootstrap detection) can
    // resolve out of order; only the newest request may write state.
    const requestSeq = useRef(0);

    const refreshKernelChannel = useCallback(async (targetSettings: AppSettings) => {
        const seq = requestSeq.current;
        try {
            const channel = await detectKernelChannel(targetSettings);
            if (channel && seq === requestSeq.current) setKernelChannel(channel);
        } catch (error) {
            console.error('[Version Detection] kernel channel failed:', error);
        }
    }, []);

    // ComfyUI version detection is reused by the mount effect and after an
    // environment switch, so it lives in a callback keyed on the target settings.
    const detectLocalVersion = useCallback(
        async (targetSettings: AppSettings) => {
            const seq = ++requestSeq.current;
            if (!window.electronAPI) {
                setLocalComfyVersion({
                    hash: t('dashboard.demoVersion'),
                    fullHash: '',
                    date: '2025-01-01'
                });
                return;
            }
            setLocalComfyVersion({ hash: t('common.loading'), fullHash: '', date: '' });
            try {
                const hash = await window.electronAPI.gitCommand('rev-parse --short HEAD', targetSettings);
                if (seq !== requestSeq.current) return;
                const fullHash = await window.electronAPI.gitCommand('rev-parse HEAD', targetSettings);
                if (seq !== requestSeq.current) return;
                const dateRaw = await window.electronAPI.gitCommand('log -1 --format=%ci', targetSettings);
                if (seq !== requestSeq.current) return;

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
                    void refreshKernelChannel(targetSettings);
                } else {
                    setLocalComfyVersion({ hash: 'Unknown', fullHash: '', date: '' });
                    setCurrentVersionId('Unknown');
                }
            } catch (e: unknown) {
                if (seq !== requestSeq.current) return;
                console.error('[Version Detection] Error:', e);
                setLocalComfyVersion({ hash: 'Error', fullHash: '', date: '' });
                setCurrentVersionId('Error');
                addLog(t('app.versionDetectFailed', { message: errorMessage(e) }), 'error');
            }
        },
        [addLog, t, refreshKernelChannel]
    );

    return {
        localComfyVersion,
        setLocalComfyVersion,
        currentVersionId,
        setCurrentVersionId,
        kernelChannel,
        detectLocalVersion,
        refreshKernelChannel
    };
}

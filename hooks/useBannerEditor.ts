import { useCallback, useState } from 'react';
import { errorMessage } from '../services/errorText';
import { useTheme } from '../ThemeContext';
import type { Translate } from './types';

/** Inline status shown by the Appearance page's banner row. */
export interface BannerNote {
    text: string;
    tone: 'ok' | 'err';
}

interface BannerEditorOptions {
    t: Translate;
    /** Optional host feedback: the Dashboard shows no inline note, so it toasts. */
    onResult?: (text: string, tone: 'ok' | 'err') => void;
}

export interface BannerEditorState {
    /** Data URL framed by the crop dialog; '' when the dialog is closed. */
    cropSource: string;
    bannerNote: BannerNote | null;
    pickBanner: () => Promise<void>;
    applyCrop: (dataUrl: string) => Promise<void>;
    clearBanner: () => Promise<void>;
    cancelCrop: () => void;
}

/**
 * Custom banner workflow shared by the Appearance page and the Dashboard hero
 * controls: pick → read (without installing) → crop → install, plus restore.
 * The crop dialog is rendered by the caller so each surface decides where it
 * mounts (it is a fixed overlay either way).
 */
export function useBannerEditor({ t, onResult }: BannerEditorOptions): BannerEditorState {
    const { setCustomBanner, setCustomBannerData } = useTheme();
    const [bannerNote, setBannerNote] = useState<BannerNote | null>(null);
    const [cropSource, setCropSource] = useState('');

    const report = useCallback(
        (text: string, tone: 'ok' | 'err') => {
            setBannerNote({ text, tone });
            onResult?.(text, tone);
        },
        [onResult]
    );

    const pickBanner = useCallback(async () => {
        try {
            const file = await window.electronAPI?.selectFile?.([
                { name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }
            ]);
            if (!file) return;
            const res = await window.electronAPI?.readBannerImage?.(file);
            if (res?.ok && res.dataUrl) setCropSource(res.dataUrl);
            else report(res?.message || t('appearance.customBannerFail'), 'err');
        } catch (error: unknown) {
            report(errorMessage(error) || t('appearance.customBannerFail'), 'err');
        }
    }, [report, t]);

    const applyCrop = useCallback(
        async (dataUrl: string) => {
            try {
                const res = await setCustomBannerData(dataUrl);
                report(
                    res?.ok
                        ? t('appearance.customBannerOn')
                        : res?.message || t('appearance.customBannerFail'),
                    res?.ok ? 'ok' : 'err'
                );
            } catch (error: unknown) {
                report(errorMessage(error) || t('appearance.customBannerFail'), 'err');
            } finally {
                // Always dismiss the crop dialog, even on a rejecting install —
                // otherwise it stays open and the busy/apply state is stuck.
                setCropSource('');
            }
        },
        [report, setCustomBannerData, t]
    );

    const clearBanner = useCallback(async () => {
        try {
            const res = await setCustomBanner(null);
            report(
                res?.ok ? t('appearance.customBannerOff') : res?.message || t('appearance.customBannerFail'),
                res?.ok ? 'ok' : 'err'
            );
        } catch (error: unknown) {
            report(errorMessage(error) || t('appearance.customBannerFail'), 'err');
        }
    }, [report, setCustomBanner, t]);

    const cancelCrop = useCallback(() => setCropSource(''), []);

    return { cropSource, bannerNote, pickBanner, applyCrop, clearBanner, cancelCrop };
}

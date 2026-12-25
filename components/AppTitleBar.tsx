import React from 'react';
import { Minus, PictureInPicture2, Square, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import type { EnvironmentSummary } from '../types';
import { dragStyle, noDragStyle, EnvSwitcher } from './AppChrome';

/** Custom title bar — double height so the product name reads as a header. */
export const AppTitleBar: React.FC<{
    version: string;
    environments: EnvironmentSummary[];
    activeEnvId: string;
    onSwitchEnvironment: (id: string) => void;
    onManageEnvironment: () => void;
    floatEnabled: boolean;
    onToggleFloat: () => void;
    chromeTokens: React.CSSProperties;
}> = ({
    version,
    environments,
    activeEnvId,
    onSwitchEnvironment,
    onManageEnvironment,
    floatEnabled,
    onToggleFloat,
    chromeTokens
}) => {
    const { t } = useTranslation();
    return (
        <div
            className="mat-chrome mat-titlebar h-16 text-ink flex items-center justify-between px-6 shrink-0 select-none"
            style={{ ...chromeTokens, ...dragStyle }}
        >
            <div className="flex items-center gap-3">
                <span className="text-[17px] font-semibold tracking-wide text-ink-bright">
                    {t('app.title')}
                </span>
                <span className="rounded-md border border-line bg-surface-card px-2 py-0.5 text-[11px] tabular-nums text-ink-muted">
                    V{version}
                </span>
                <EnvSwitcher
                    environments={environments}
                    activeEnvId={activeEnvId}
                    onSwitch={onSwitchEnvironment}
                    onManage={onManageEnvironment}
                />
            </div>
            <div className="flex items-center gap-1" style={noDragStyle}>
                <button
                    onClick={onToggleFloat}
                    className={`w-10 h-9 rounded-md flex items-center justify-center transition-colors ${floatEnabled ? 'bg-brandSoft text-brand' : 'text-ink-muted hover:bg-wash hover:text-ink-bright'}`}
                    title={t('window.floatWindow')}
                    data-tip-placement="top"
                    aria-label={t('window.floatWindow')}
                    aria-pressed={floatEnabled}
                >
                    <PictureInPicture2 size={15} />
                </button>
                <button
                    onClick={() => {
                        void window.electronAPI?.minimizeWindow?.();
                    }}
                    className="w-10 h-9 rounded-md flex items-center justify-center text-ink-muted hover:bg-wash hover:text-ink-bright transition-colors"
                    title={t('window.minimize')}
                    data-tip-placement="top"
                    aria-label={t('window.minimize')}
                >
                    <Minus size={16} />
                </button>
                <button
                    onClick={() => {
                        void window.electronAPI?.maximizeWindow?.();
                    }}
                    className="w-10 h-9 rounded-md flex items-center justify-center text-ink-muted hover:bg-wash hover:text-ink-bright transition-colors"
                    title={t('window.maximize')}
                    data-tip-placement="top"
                    aria-label={t('window.maximize')}
                >
                    <Square size={13} />
                </button>
                <button
                    onClick={() => {
                        void window.electronAPI?.closeWindow?.();
                    }}
                    className="w-10 h-9 rounded-md flex items-center justify-center text-ink-muted hover:bg-red-600 hover:text-[#FBF7F2] transition-colors"
                    title={t('window.close')}
                    data-tip-placement="top"
                    aria-label={t('window.close')}
                >
                    <X size={16} />
                </button>
            </div>
        </div>
    );
};

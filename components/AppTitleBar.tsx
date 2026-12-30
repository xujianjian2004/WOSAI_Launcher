import React from 'react';
import { Minus, Square, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { AppStatus } from '../types';
import type { EnvironmentSummary } from '../types';
import { dragStyle, noDragStyle, EnvSwitcher } from './AppChrome';

type RuntimeState = 'notRunning' | 'starting' | 'running' | 'stopped';

const RUNTIME_STYLE: Record<RuntimeState, { pill: string; dot: string; labelKey: string }> = {
    notRunning: {
        pill: 'border-line bg-surface-card text-ink-muted',
        dot: '',
        labelKey: 'window.notRunning'
    },
    starting: {
        // Title bar sits on the dark chrome, while the dashboard status label
        // resolves the warning token on the light canvas. Match that orange hue
        // with a light variant so both read as the same status family.
        pill: 'border-orange-400/40 bg-orange-500/10 text-orange-300',
        dot: 'ui-status-dot--busy',
        labelKey: 'window.starting'
    },
    running: {
        pill: 'border-statusSuccessBorder bg-statusSuccessSoft text-statusSuccess',
        dot: 'ui-status-dot--live',
        labelKey: 'window.running'
    },
    stopped: {
        // Dashboard renders the stopped label with the neutral faint ink; keep
        // the title-bar pill in the same neutral family instead of red.
        pill: 'border-line bg-surface-card text-ink-faint',
        dot: '',
        labelKey: 'window.stopped'
    }
};

function runtimeStateOf(status: AppStatus, hasStopped: boolean): RuntimeState {
    if (status === AppStatus.STARTING) return 'starting';
    if (status === AppStatus.RUNNING) return 'running';
    if (status === AppStatus.STOPPING || hasStopped) return 'stopped';
    return 'notRunning';
}

/** Custom title bar — double height so the product name reads as a header. */
export const AppTitleBar: React.FC<{
    version: string;
    environments: EnvironmentSummary[];
    activeEnvId: string;
    onSwitchEnvironment: (id: string) => void;
    onManageEnvironment: () => void;
    status: AppStatus;
    hasStopped: boolean;
    chromeTokens: React.CSSProperties;
}> = ({
    version,
    environments,
    activeEnvId,
    onSwitchEnvironment,
    onManageEnvironment,
    status,
    hasStopped,
    chromeTokens
}) => {
    const { t } = useTranslation();
    const runtimeState = runtimeStateOf(status, hasStopped);
    const runtimeStyle = RUNTIME_STYLE[runtimeState];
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
                <div
                    role="status"
                    className={`mr-2 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${runtimeStyle.pill}`}
                >
                    <span aria-hidden="true" className={`ui-status-dot ${runtimeStyle.dot}`} />
                    {t(runtimeStyle.labelKey)}
                </div>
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

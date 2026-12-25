import React, { useState } from 'react';
import { Boxes, ChevronRight, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useTranslation } from '../i18n';
import type { EnvironmentSummary } from '../types';

/** Electron's window-drag CSS properties are not in React's CSSProperties type. */
export type ElectronChromeStyle = React.CSSProperties & { WebkitAppRegion?: 'drag' | 'no-drag' };
export const dragStyle: ElectronChromeStyle = { WebkitAppRegion: 'drag' };
export const noDragStyle: ElectronChromeStyle = { WebkitAppRegion: 'no-drag' };

/** Compact environment switcher for the title bar. Hidden for single-environment users. */
export const EnvSwitcher: React.FC<{
    environments: EnvironmentSummary[];
    activeEnvId: string;
    onSwitch: (id: string) => void;
    onManage: () => void;
}> = ({ environments, activeEnvId, onSwitch, onManage }) => {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    if (!environments.length) return null;
    const active = environments.find((e) => e.id === activeEnvId) || environments[0];
    return (
        <div className="relative" style={noDragStyle}>
            <button
                onClick={() => setOpen((o) => !o)}
                onBlur={() => window.setTimeout(() => setOpen(false), 140)}
                className="flex items-center gap-1.5 rounded-md border border-line bg-surface-card px-2 py-1 text-[11px] text-ink-soft transition-colors hover:border-brand"
                title={t('env.title')}
                data-tip-placement="top"
            >
                <Boxes size={12} className="text-ink-faint" />
                <span className="max-w-[120px] truncate">{active.name}</span>
                {environments.length > 1 && (
                    <ChevronRight
                        size={11}
                        className={`text-ink-faint transition-transform ${open ? 'rotate-90' : ''}`}
                    />
                )}
            </button>
            {open && (
                <div className="absolute left-0 top-full z-50 mt-1 w-64 rounded-lg border border-line bg-surface-card p-1.5 shadow-2xl">
                    {environments.map((e) => (
                        <button
                            key={e.id}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                                onSwitch(e.id);
                                setOpen(false);
                            }}
                            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors ${e.id === activeEnvId ? 'bg-brandSoft text-ink-bright' : 'text-ink-soft hover:bg-wash'}`}
                        >
                            <span className="min-w-0 flex-1">
                                <span className="block truncate font-medium">{e.name}</span>
                                <span className="block truncate text-[11px] text-ink-faint">
                                    {e.comfyDir || t('env.notDetected')}
                                </span>
                            </span>
                            {!e.installed && (
                                <AlertCircle
                                    size={12}
                                    className="shrink-0 text-statusWarning"
                                    aria-label={t('env.notInstalled')}
                                />
                            )}
                            {e.id === activeEnvId && (
                                <CheckCircle2 size={14} className="shrink-0 text-brand" />
                            )}
                        </button>
                    ))}
                    <div className="mt-1 border-t border-line pt-1">
                        <button
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                                onManage();
                                setOpen(false);
                            }}
                            className="w-full rounded-md px-2.5 py-1.5 text-left text-xs text-ink-muted hover:bg-wash"
                        >
                            {t('env.manage')}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

/** Compact navigation item component. */
export const NavItem: React.FC<{
    id: string;
    icon: React.ReactNode;
    label: string;
    active: boolean;
    onClick: () => void;
    register: (el: HTMLButtonElement | null) => void;
    onHover: (id: string) => void;
    onLeave: () => void;
}> = ({ id, icon, label, active, onClick, register, onHover, onLeave }) => (
    <button
        ref={register}
        onClick={onClick}
        onMouseEnter={() => onHover(id)}
        onMouseLeave={onLeave}
        aria-current={active ? 'page' : undefined}
        className={`
      relative z-10 w-[72px] h-[72px] flex flex-col items-center justify-center gap-2 rounded-lg
      border border-transparent transition-[color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95
      ${active ? 'text-[var(--nav-active-fg)]' : 'hover:text-ink-bright'}
    `}
    >
        <div
            className={`text-xl transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${active ? 'scale-110' : 'scale-100'}`}
        >
            {icon}
        </div>
        <span className="text-[14px] font-medium leading-none">{label}</span>
    </button>
);

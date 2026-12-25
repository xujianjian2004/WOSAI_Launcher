import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Check, Star, AlertCircle, FolderOpen } from 'lucide-react';
import { EnvironmentSummary } from '../types';
import { useTranslation } from '../i18n';

interface EnvManagerProps {
    activeEnvId: string;
    onEnvChanged: () => void;
    notify: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

/**
 * Manage the list of ComfyUI installs. The active environment's paths ARE the
 * ones the rest of the app resolves (see electron/environments.cjs), so "star"
 * here is what the title-bar switcher reflects. Editing the current env's paths
 * happens in the path fields above; this section handles the roster.
 */
export const EnvManager: React.FC<EnvManagerProps> = ({ activeEnvId, onEnvChanged, notify }) => {
    const { t } = useTranslation();
    const [list, setList] = useState<EnvironmentSummary[]>([]);

    const refresh = useCallback(async () => {
        const res = await window.electronAPI?.envList?.();
        if (res?.ok) setList(res.environments || []);
    }, []);

    useEffect(() => {
        refresh();
    }, [refresh, activeEnvId]);

    const add = useCallback(async () => {
        const dir = await window.electronAPI?.selectDirectory?.();
        if (!dir) return;
        // window.prompt is NOT implemented in Electron renderers (it always
        // returns null), so the old code silently fed an empty name every time.
        // Default to the folder name — the inline input in the roster renames it.
        const name = dir.split(/[\\/]/).filter(Boolean).pop() || '';
        const res = await window.electronAPI?.envAdd?.({ comfyDir: dir, name });
        if (res?.ok) {
            notify(t('env.added', { name: name || dir }), 'success');
            await refresh();
        } else notify(res?.message || t('env.addFailed'), 'error');
    }, [refresh, notify, t]);

    const activate = useCallback(
        async (id: string) => {
            const res = await window.electronAPI?.envSetActive?.(id);
            if (res?.ok) {
                await refresh();
                onEnvChanged();
                const name = (res.environments || []).find((e) => e.id === res.activeEnvId)?.name;
                notify(t('env.switched', { name: name || id }), 'success');
            } else notify(res?.message || t('env.switchFailed'), 'error');
        },
        [refresh, onEnvChanged, notify, t]
    );

    const remove = useCallback(
        async (id: string) => {
            const res = await window.electronAPI?.envRemove?.(id);
            if (res?.ok) {
                await refresh();
                onEnvChanged();
                notify(t('env.removed'), 'success');
            } else notify(res?.message || t('env.removeFailed'), 'error');
        },
        [refresh, onEnvChanged, notify, t]
    );

    const rename = useCallback(
        async (id: string, name: string) => {
            await window.electronAPI?.envRename?.(id, name);
            await refresh();
        },
        [refresh]
    );

    return (
        <div className="flex flex-col gap-2">
            {/* Only the roster list scrolls — the add button below stays
                visible no matter how many installs are registered. */}
            <div className="flex max-h-[96px] flex-col gap-2 overflow-y-auto scrollbar-default pr-1">
                {list.map((env) => (
                    <div
                        key={env.id}
                        className={`flex shrink-0 items-center gap-3 rounded-lg border px-4 py-2.5 ${env.id === activeEnvId ? 'border-brand bg-brandSoft' : 'border-line bg-surface-card'}`}
                    >
                        <button
                            onClick={() => env.id !== activeEnvId && activate(env.id)}
                            className="shrink-0"
                            title={env.id === activeEnvId ? t('env.current') : t('env.setActive')}
                            data-tip-placement="top"
                        >
                            <Star
                                size={16}
                                className={
                                    env.id === activeEnvId
                                        ? 'fill-current text-brand'
                                        : 'text-ink-faint hover:text-ink-soft'
                                }
                            />
                        </button>
                        <div className="min-w-0 flex-1">
                            <input
                                defaultValue={env.name}
                                onBlur={(event) => {
                                    const v = event.target.value.trim();
                                    if (v && v !== env.name) rename(env.id, v);
                                }}
                                className="w-full bg-transparent text-sm font-medium text-ink focus:outline-none"
                            />
                            <div className="flex items-center gap-1.5 truncate text-xs text-ink-faint">
                                <FolderOpen size={11} className="shrink-0" />
                                <span className="truncate" title={env.comfyDir}>
                                    {env.comfyDir || t('env.notDetected')}
                                </span>
                            </div>
                        </div>
                        {!env.installed && env.comfyDir && (
                            <AlertCircle
                                size={14}
                                className="shrink-0 text-statusWarning"
                                aria-label={t('env.notInstalled')}
                            />
                        )}
                        {env.id === activeEnvId && <Check size={14} className="shrink-0 text-brand" />}
                        {list.length > 1 && (
                            <button
                                onClick={() => remove(env.id)}
                                className="ui-icon-btn shrink-0 hover:text-red-400"
                                title={t('env.remove')}
                                data-tip-placement="top"
                                disabled={env.id === activeEnvId && list.length <= 1}
                            >
                                <Trash2 size={14} />
                            </button>
                        )}
                    </div>
                ))}
            </div>
            <button onClick={add} className="ui-btn-secondary mt-0.5 self-start px-3 py-1.5">
                <Plus size={14} /> {t('env.add')}
            </button>
        </div>
    );
};

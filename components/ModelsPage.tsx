import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Plus,
    FolderOpen,
    RefreshCw,
    Save,
    Trash2,
    ToggleLeft,
    ToggleRight,
    Boxes,
    AlertCircle
} from 'lucide-react';
import { AppSettings, ModelLibrary } from '../types';
import { useTranslation } from '../i18n';
import { errorMessage } from '../services/errorText';

interface ModelsPageProps {
    settings: AppSettings;
    onSaveSettings: (settings: AppSettings) => void;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    onOpenSettings: () => void;
    compactTop?: boolean;
}

/**
 * External model libraries feed ComfyUI through extra_model_paths.yaml. This
 * page manages those libraries (add / enable / rescan / remove) and writes the
 * file on demand. The library list is the source of truth in settings; the yaml
 * is a derived artifact regenerated on Apply.
 */
export const ModelsPage: React.FC<ModelsPageProps> = ({
    settings,
    onSaveSettings,
    onNotify,
    onOpenSettings,
    compactTop
}) => {
    const { t } = useTranslation();
    const libraries = useMemo(() => settings.modelLibraries || [], [settings.modelLibraries]);
    const [applying, setApplying] = useState(false);
    const [addBusy, setAddBusy] = useState(false);
    const [foreign, setForeign] = useState(false);
    const [comfyReady, setComfyReady] = useState(true);
    const [expanded, setExpanded] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        if (!window.electronAPI?.listModelLibraries) return;
        try {
            const res = await window.electronAPI.listModelLibraries(settings);
            setForeign(Boolean(res.exists && res.managed === false));
            setComfyReady(res.sourceExists !== false);
        } catch (error: unknown) {
            // A rejecting list must not be an unhandled rejection at mount; leave
            // the previous state, the Apply path surfaces its own errors.
        }
    }, [settings]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const persist = useCallback(
        (next: ModelLibrary[]) => {
            onSaveSettings({ ...settings, modelLibraries: next });
        },
        [settings, onSaveSettings]
    );

    const addLibrary = useCallback(async () => {
        const dir = await window.electronAPI?.selectDirectory?.();
        if (!dir) return;
        setAddBusy(true);
        try {
            const res = await window.electronAPI?.addModelLibrary?.(settings, dir);
            if (res?.ok && res.library) {
                persist([...libraries, res.library]);
                if ((res.discovered || 0) === 0) {
                    onNotify?.(t('models.noCategoriesHint'), 'info');
                } else {
                    onNotify?.(
                        t('models.added', { name: res.library.name, count: res.discovered || 0 }),
                        'success'
                    );
                }
            } else {
                onNotify?.(res?.message || t('models.addFailed'), 'error');
            }
        } catch (error: unknown) {
            onNotify?.(errorMessage(error) || t('models.addFailed'), 'error');
        } finally {
            setAddBusy(false);
        }
    }, [settings, libraries, persist, onNotify, t]);

    const toggle = useCallback(
        (id: string) => {
            persist(libraries.map((l) => (l.id === id ? { ...l, enabled: !l.enabled } : l)));
        },
        [libraries, persist]
    );

    const remove = useCallback(
        (id: string) => {
            persist(libraries.filter((l) => l.id !== id));
            setForeign(false);
        },
        [libraries, persist]
    );

    const rename = useCallback(
        (id: string, name: string) => {
            persist(libraries.map((l) => (l.id === id ? { ...l, name } : l)));
        },
        [libraries, persist]
    );

    const rescan = useCallback(
        async (id: string) => {
            try {
                const res = await window.electronAPI?.rescanModelLibrary?.(settings, id);
                if (res?.ok) {
                    persist(res.libraries);
                    onNotify?.(t('models.rescanned'), 'success');
                }
            } catch (error: unknown) {
                onNotify?.(errorMessage(error) || t('models.rescanFailed') || '', 'error');
            }
        },
        [settings, persist, onNotify, t]
    );

    const apply = useCallback(
        async (force = false) => {
            setApplying(true);
            try {
                const res = await window.electronAPI?.applyModelLibraries?.(settings, { libraries, force });
                if (res?.ok) {
                    setForeign(false);
                    onNotify?.(t('models.applied', { file: res.file || '' }), 'success');
                    refresh();
                } else if (res?.code === 'FOREIGN_FILE') {
                    setForeign(true);
                    onNotify?.(res.message || t('models.foreignDetected'), 'error');
                } else {
                    onNotify?.(res?.message || t('models.applyFailed'), 'error');
                }
            } catch (error: unknown) {
                onNotify?.(errorMessage(error) || t('models.applyFailed'), 'error');
            } finally {
                setApplying(false);
            }
        },
        [settings, libraries, onNotify, t, refresh]
    );

    const enabledCount = libraries.filter((l) => l.enabled).length;

    return (
        <div className="h-full flex flex-col overflow-y-auto scrollbar-default px-6 pb-6">
            <div className={compactTop ? 'pt-3' : 'pt-6'}>
                <div className="flex items-center gap-2 text-sm text-ink-muted">
                    <Boxes size={16} />
                    <span>{t('models.intro')}</span>
                </div>

                {!comfyReady && (
                    <div className="mt-3 flex items-center gap-2 rounded-lg border border-line bg-surface-inset px-4 py-2.5 text-xs text-statusWarning">
                        <AlertCircle size={14} />
                        <span>{t('models.noComfy')}</span>
                        <button onClick={onOpenSettings} className="ui-btn-ghost ml-auto px-2 py-1">
                            {t('models.openSettings')}
                        </button>
                    </div>
                )}

                <div className="mt-4 flex items-center gap-2">
                    <button onClick={addLibrary} disabled={addBusy} className="ui-btn-primary px-3 py-2">
                        <Plus size={14} /> {t('models.add')}
                    </button>
                    <div className="flex-1" />
                    <button
                        onClick={() => apply(false)}
                        disabled={applying || libraries.length === 0}
                        className="ui-btn-secondary px-3 py-2"
                    >
                        <Save size={14} /> {applying ? t('models.applying') : t('models.apply')}
                    </button>
                </div>

                {foreign && (
                    <div className="mt-3 flex items-center gap-2 rounded-lg border border-statusWarningBorder bg-statusWarningSoft px-4 py-2.5 text-xs text-statusWarning">
                        <AlertCircle size={14} />
                        <span>{t('models.foreignDetected')}</span>
                        <button
                            onClick={() => apply(true)}
                            disabled={applying}
                            className="ui-btn-danger ml-auto px-2 py-1"
                        >
                            {t('models.overwrite')}
                        </button>
                    </div>
                )}

                {libraries.length === 0 ? (
                    <div className="mt-8 flex flex-col items-center gap-2 text-center text-sm text-ink-faint">
                        <FolderOpen size={28} className="opacity-50" />
                        <span>{t('models.empty')}</span>
                        <span className="text-xs">{t('models.emptyHint')}</span>
                    </div>
                ) : (
                    <div className="mt-4 flex flex-col gap-2">
                        <div className="text-xs text-ink-faint">
                            {t('models.summary', { total: libraries.length, enabled: enabledCount })}
                        </div>
                        {libraries.map((library) => {
                            const categories = Object.keys(library.mapping || {});
                            const isOpen = expanded === library.id;
                            return (
                                <div
                                    key={library.id}
                                    className="rounded-lg border border-line bg-surface-card overflow-hidden"
                                >
                                    <div className="flex items-center gap-3 px-4 py-3">
                                        <button
                                            onClick={() => toggle(library.id)}
                                            className="text-ink-muted hover:text-ink"
                                            title={library.enabled ? t('models.disable') : t('models.enable')}
                                            data-tip-placement="top"
                                        >
                                            {library.enabled ? (
                                                <ToggleRight size={22} className="text-green-400" />
                                            ) : (
                                                <ToggleLeft size={22} />
                                            )}
                                        </button>
                                        <div className="min-w-0 flex-1">
                                            <input
                                                value={library.name}
                                                onChange={(event) => rename(library.id, event.target.value)}
                                                className="w-full bg-transparent text-sm font-medium text-ink focus:outline-none"
                                            />
                                            <div className="truncate text-xs text-ink-faint">
                                                {library.basePath}
                                            </div>
                                        </div>
                                        <span
                                            className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] tabular-nums ${categories.length ? 'bg-blue-600/15 text-blue-400' : 'bg-surface-hover text-ink-faint'}`}
                                        >
                                            {t('models.categories', { count: categories.length })}
                                        </span>
                                        <button
                                            onClick={() => rescan(library.id)}
                                            className="ui-icon-btn"
                                            title={t('models.rescan')}
                                            data-tip-placement="top"
                                        >
                                            <RefreshCw size={14} />
                                        </button>
                                        <button
                                            onClick={() => setExpanded(isOpen ? null : library.id)}
                                            className="ui-btn-ghost px-2 py-1 text-xs"
                                        >
                                            {isOpen ? t('common.close') : t('models.details')}
                                        </button>
                                        <button
                                            onClick={() => remove(library.id)}
                                            className="ui-icon-btn hover:text-red-400"
                                            title={t('models.remove')}
                                            data-tip-placement="top"
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                    {isOpen && (
                                        <div className="border-t border-line px-4 py-3">
                                            {categories.length === 0 ? (
                                                <span className="text-xs text-ink-faint">
                                                    {t('models.noCategoriesDetected')}
                                                </span>
                                            ) : (
                                                <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                                                    {categories.map((cat) => (
                                                        <div key={cat} className="flex justify-between gap-3">
                                                            <span className="text-ink-muted">{cat}</span>
                                                            <span
                                                                className="truncate text-ink-soft"
                                                                title={library.mapping[cat]}
                                                            >
                                                                {library.mapping[cat]}
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
};

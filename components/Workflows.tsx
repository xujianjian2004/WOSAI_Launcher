import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Workflow as WorkflowIcon,
    RefreshCw,
    Upload,
    FolderPlus,
    Download,
    Pencil,
    Trash2,
    AlertTriangle,
    Check
} from 'lucide-react';
import { useTranslation } from '../i18n';
import { AppSettings, WorkflowItem } from '../types';
import { errorMessage } from '../services/errorText';

/**
 * Workflow library (Astral-style): the ComfyUI user workflows with folder
 * categories, api-format export and a missing-node scan. One screen: the list
 * scrolls inside its panel, the toolbar stays visible.
 */
interface Props {
    settings: AppSettings;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const fmtDate = (ms: number) =>
    ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-') : '';

export const Workflows: React.FC<Props> = ({ settings, onNotify }) => {
    const { t } = useTranslation();
    const [items, setItems] = useState<WorkflowItem[]>([]);
    const [categories, setCategories] = useState<string[]>([]);
    const [root, setRoot] = useState('');
    const [category, setCategory] = useState('');
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [missing, setMissing] = useState<Record<string, string[]>>({});
    const [scanning, setScanning] = useState(false);
    const [renaming, setRenaming] = useState<{ file: string; value: string } | null>(null);
    const [confirmFile, setConfirmFile] = useState<string | null>(null);
    const [newCategory, setNewCategory] = useState('');
    const [showNewCategory, setShowNewCategory] = useState(false);

    const refresh = useCallback(async () => {
        if (!window.electronAPI?.listWorkflows) return;
        setLoading(true);
        setLoadError(null);
        try {
            const res = await window.electronAPI.listWorkflows(settings);
            if (res?.ok) {
                setItems(res.items);
                setCategories(res.categories);
                setRoot(res.root || '');
            } else {
                // 面板内有常驻错误条和重试按钮，不再叠加同文案的 toast。
                setLoadError(res?.message || t('workflows.loadUnknown'));
            }
        } catch (error: unknown) {
            setLoadError(errorMessage(error));
        } finally {
            setLoading(false);
        }
    }, [settings, t]);

    // Re-scan when the active environment changes — not on every App render:
    // onNotify is an inline prop and would otherwise re-trigger the whole list
    // IPC on each log batch.
    // Re-scan on environment change only, using the latest refresh callback
    // without re-triggering on inline onNotify prop identity changes.
    const refreshRef = useRef(refresh);
    refreshRef.current = refresh;
    useEffect(() => {
        void refreshRef.current();
    }, [settings]);

    const visible = useMemo(
        () =>
            category
                ? items.filter((i) => i.category === category || i.category.startsWith(category + '/'))
                : items,
        [items, category]
    );

    const doImport = async () => {
        const file = await window.electronAPI?.selectFile?.([
            { name: 'Workflow', extensions: ['json', 'png'] }
        ]);
        if (!file) return;
        const res = await window.electronAPI?.importWorkflow?.(settings, file, category);
        if (res?.ok) {
            onNotify?.(t('workflows.importDone', { file: res.file || '' }), 'success');
            void refresh();
        } else onNotify?.(t('workflows.opFailed', { error: res?.message || '' }), 'error');
    };

    const doExportApi = async (file: string) => {
        // Custom destination folder first (cancel = no-op); empty falls back to
        // beside the source file inside the service.
        const dir = await window.electronAPI?.selectDirectory?.();
        if (!dir) return;
        const res = await window.electronAPI?.exportWorkflowApi?.(settings, file, dir);
        if (res?.ok)
            onNotify?.(
                res.loose
                    ? t('workflows.exportLoose', { path: res.path || '', count: res.loose })
                    : t('workflows.exportDone', { path: res.path || '' }),
                res.loose ? 'info' : 'success'
            );
        else onNotify?.(t('workflows.opFailed', { error: res?.message || '' }), 'error');
    };

    const doScan = async () => {
        const jsons = visible.filter((i) => i.kind === 'json').slice(0, 50);
        if (!jsons.length) return;
        setScanning(true);
        const next: Record<string, string[]> = {};
        let unknown = false;
        try {
            for (const item of jsons) {
                const res = await window.electronAPI?.scanWorkflowPlugins?.(settings, item.file);
                if (res?.ok) {
                    if (res.unknown) unknown = true;
                    if (res.missing?.length) next[item.file] = res.missing;
                }
            }
            setMissing(next);
            if (unknown) onNotify?.(t('workflows.scanUnknown'), 'info');
            else onNotify?.(t('workflows.scanDone', { count: Object.keys(next).length }), 'success');
        } catch (error: unknown) {
            // A rejecting scan must not leave scanning stuck true (disabled button).
            onNotify?.(t('workflows.opFailed', { error: errorMessage(error) || '' }), 'error');
        } finally {
            setScanning(false);
        }
    };

    const doRename = async () => {
        if (!renaming) return;
        try {
            const res = await window.electronAPI?.renameWorkflow?.(settings, renaming.file, renaming.value);
            if (res?.ok) {
                void refresh();
            } else onNotify?.(t('workflows.opFailed', { error: res?.message || '' }), 'error');
        } catch (error: unknown) {
            onNotify?.(t('workflows.opFailed', { error: errorMessage(error) || '' }), 'error');
        } finally {
            setRenaming(null);
        }
    };

    const doDelete = async (file: string) => {
        setConfirmFile(null);
        try {
            const res = await window.electronAPI?.deleteWorkflow?.(settings, file);
            if (res?.ok) {
                onNotify?.(t('workflows.deleteDone'), 'success');
                void refresh();
            } else onNotify?.(t('workflows.opFailed', { error: res?.message || '' }), 'error');
        } catch (error: unknown) {
            onNotify?.(t('workflows.opFailed', { error: errorMessage(error) || '' }), 'error');
        }
    };

    const doCreateCategory = async () => {
        const name = newCategory.trim();
        setShowNewCategory(false);
        setNewCategory('');
        if (!name) return;
        const res = await window.electronAPI?.createWorkflowCategory?.(
            settings,
            category ? `${category}/${name}` : name
        );
        if (res?.ok) void refresh();
        else onNotify?.(t('workflows.opFailed', { error: res?.message || '' }), 'error');
    };

    return (
        <div className="flex h-full flex-col overflow-hidden px-8 pt-4 pb-6">
            <div className="flex shrink-0 items-center gap-2">
                <WorkflowIcon size={18} className="text-brandInk" />
                <h1 className="text-base font-semibold text-ink">{t('workflows.title')}</h1>
                <div className="ml-auto flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => void refresh()}
                        disabled={loading}
                        className="ui-icon-btn"
                        title={t('workflows.refresh')}
                        data-tip-placement="top"
                    >
                        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                    </button>
                    <button
                        type="button"
                        onClick={() => void doScan()}
                        disabled={scanning || !visible.length}
                        className="ui-btn-secondary px-3 py-1.5 disabled:opacity-50"
                    >
                        <AlertTriangle size={13} />
                        {scanning ? t('workflows.scanning') : t('workflows.scan')}
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowNewCategory((s) => !s)}
                        className="ui-btn-secondary px-3 py-1.5"
                    >
                        <FolderPlus size={13} />
                        {t('workflows.newCategory')}
                    </button>
                    <button
                        type="button"
                        onClick={() => void doImport()}
                        className="ui-btn-primary px-3 py-1.5"
                    >
                        <Upload size={13} />
                        {t('workflows.import')}
                    </button>
                </div>
            </div>
            <div className="mt-1 shrink-0 truncate text-[11px] text-ink-faint" title={root}>
                {t('workflows.rootHint', { root })}
            </div>

            {showNewCategory && (
                <div className="mt-2 flex shrink-0 items-center gap-2">
                    <input
                        autoFocus
                        value={newCategory}
                        onChange={(e) => setNewCategory(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') void doCreateCategory();
                            if (e.key === 'Escape') setShowNewCategory(false);
                        }}
                        placeholder={t('workflows.categoryPlaceholder')}
                        className="ui-field w-56 text-xs"
                    />
                    <button
                        type="button"
                        onClick={() => void doCreateCategory()}
                        className="ui-btn-primary px-3 py-1.5"
                    >
                        <Check size={13} />
                        {t('workflows.create')}
                    </button>
                </div>
            )}

            {/* Category chips: 全部 + folder tree */}
            <div className="mt-2 flex shrink-0 flex-wrap gap-1.5">
                <button
                    type="button"
                    onClick={() => setCategory('')}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${category === '' ? 'border-brand bg-brandSoft text-ink' : 'border-line text-ink-muted hover:bg-wash'}`}
                >
                    {t('workflows.all')}（{items.length}）
                </button>
                {categories.map((cat) => (
                    <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat === category ? '' : cat)}
                        title={cat}
                        className={`max-w-[200px] truncate rounded-full border px-2.5 py-1 text-xs transition-colors ${category === cat ? 'border-brand bg-brandSoft text-ink' : 'border-line text-ink-muted hover:bg-wash'}`}
                    >
                        {cat}
                    </button>
                ))}
            </div>

            {loadError && visible.length > 0 && (
                <div className="mt-2 flex shrink-0 items-center gap-2 rounded-md border border-statusDangerBorder bg-statusDangerSoft px-3 py-1.5 text-xs text-statusDanger">
                    <AlertTriangle size={13} className="shrink-0" />
                    <span className="min-w-0 break-words">
                        {t('workflows.loadFailed', { error: loadError })}
                    </span>
                    <button
                        type="button"
                        onClick={() => void refresh()}
                        className="ui-btn-secondary ml-auto shrink-0 px-2.5 py-1"
                    >
                        {t('versions.retry')}
                    </button>
                </div>
            )}

            <div className="ui-panel mt-3 flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 overflow-y-auto scrollbar-default px-3 py-2">
                    {loading && !visible.length ? (
                        <div className="mt-10 flex items-center justify-center gap-2 text-sm text-ink-muted">
                            <RefreshCw size={14} className="animate-spin" /> {t('common.loading')}
                        </div>
                    ) : loadError && !visible.length ? (
                        <div className="mt-10 flex flex-col items-center justify-center gap-3 px-6 text-center text-ink-muted">
                            <AlertTriangle size={20} className="text-statusWarning" />
                            <p className="max-w-[520px] break-words text-sm">
                                {t('workflows.loadFailed', { error: loadError })}
                            </p>
                            <button
                                type="button"
                                onClick={() => void refresh()}
                                className="ui-btn-secondary px-4 py-1.5"
                            >
                                {t('versions.retry')}
                            </button>
                        </div>
                    ) : !visible.length ? (
                        <div className="mt-10 text-center text-sm text-ink-muted">{t('workflows.empty')}</div>
                    ) : (
                        visible.map((item) => (
                            <div
                                key={item.file}
                                className="group relative flex items-center gap-3 rounded-lg px-2.5 py-1.5 hover:bg-wash"
                            >
                                <span
                                    className="min-w-0 flex-1 truncate text-[13px] text-ink"
                                    title={item.file}
                                >
                                    {renaming?.file === item.file ? (
                                        <input
                                            autoFocus
                                            value={renaming.value}
                                            onChange={(e) =>
                                                setRenaming((r) => r && { ...r, value: e.target.value })
                                            }
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') void doRename();
                                                if (e.key === 'Escape') setRenaming(null);
                                            }}
                                            onBlur={() => void doRename()}
                                            className="ui-field w-full text-xs"
                                        />
                                    ) : (
                                        item.name
                                    )}
                                </span>
                                {item.category && (
                                    <span
                                        className="max-w-[160px] shrink-0 truncate rounded bg-surface-inset px-1.5 py-0.5 text-[10px] text-ink-faint"
                                        title={item.category}
                                    >
                                        {item.category}
                                    </span>
                                )}
                                {item.kind === 'png' && (
                                    <span className="shrink-0 text-[10px] text-ink-faint">PNG</span>
                                )}
                                {missing[item.file]?.length ? (
                                    <span
                                        className="shrink-0 rounded-full bg-statusWarningSoft px-2 py-0.5 text-[10px] text-statusWarning"
                                        title={missing[item.file].join(', ')}
                                    >
                                        {t('workflows.missingNodes', { count: missing[item.file].length })}
                                    </span>
                                ) : null}
                                <span className="shrink-0 text-[10px] tabular-nums text-ink-faint">
                                    {fmtDate(item.mtime)}
                                </span>
                                {item.kind === 'json' && (
                                    <button
                                        type="button"
                                        onClick={() => void doExportApi(item.file)}
                                        data-tip-placement="top"
                                        className="ui-icon-btn opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                        title={t('workflows.exportApi')}
                                    >
                                        <Download size={13} />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setRenaming({ file: item.file, value: item.name })}
                                    data-tip-placement="top"
                                    className="ui-icon-btn opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                    title={t('workflows.rename')}
                                >
                                    <Pencil size={13} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfirmFile(item.file)}
                                    data-tip-placement="top"
                                    className={`ui-icon-btn ${confirmFile === item.file ? 'text-statusDanger' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
                                    title={t('workflows.delete')}
                                >
                                    <Trash2 size={13} />
                                </button>
                                {confirmFile === item.file && (
                                    <>
                                        {/* transparent click-catcher closes the popover */}
                                        <div
                                            className="fixed inset-0 z-20"
                                            onClick={() => setConfirmFile(null)}
                                        />
                                        <div className="glass-panel absolute right-2 top-full z-30 mt-1 w-60 rounded-lg border border-line-strong p-3 text-xs animate-fade-in">
                                            <div className="leading-5 text-ink">
                                                {t('workflows.deleteQuestion', { name: item.name })}
                                            </div>
                                            <div className="mt-2 flex justify-end gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setConfirmFile(null)}
                                                    className="ui-btn-ghost px-2.5 py-1"
                                                >
                                                    {t('common.cancel')}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => void doDelete(item.file)}
                                                    className="ui-btn-danger px-2.5 py-1"
                                                >
                                                    {t('workflows.delete')}
                                                </button>
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
};

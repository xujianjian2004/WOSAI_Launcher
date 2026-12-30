import React, { useCallback, useState } from 'react';
import { Copy, Search, ShieldAlert, Trash2, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { AppSettings } from '../types';
import { errorMessage } from '../services/errorText';

/**
 * Model tools (Astral-style): duplicate-model cleanup and metadata lookup in
 * one tab. Two stacked panels, each with its own internal scroll so the tab
 * still fits one screen.
 */
interface DupGroup {
    hash: string;
    size: number;
    files: string[];
}
interface MetaCandidate {
    source: string;
    id: string;
    name: string;
    type?: string;
    pageUrl?: string;
    nsfw?: boolean;
    creator?: string;
}
interface CivitaiVersion {
    name: string;
    trainedWords: string[];
    files: Array<{ name: string; size: number; sha256: string; type: string }>;
    preview: string;
}

const fmtSize = (bytes: number) => {
    if (!bytes) return '-';
    const mb = bytes / 1024 / 1024;
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
};

export const ModelToolsPage: React.FC<{
    settings: AppSettings;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    compactTop?: boolean;
}> = ({ settings, onNotify, compactTop }) => {
    const { t } = useTranslation();

    // ── duplicates ────────────────────────────────────────────────────────────
    const [scanning, setScanning] = useState(false);
    const [groups, setGroups] = useState<DupGroup[] | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [confirmDelete, setConfirmDelete] = useState(false);

    const scan = useCallback(async () => {
        if (!window.electronAPI?.scanModelDuplicates) return;
        setScanning(true);
        setGroups(null);
        setSelected(new Set());
        setConfirmDelete(false);
        try {
            const res = await window.electronAPI.scanModelDuplicates(settings);
            if (res.ok) {
                const list = res.groups || [];
                setGroups(list);
                // keep the first file of every group, preselect the rest
                const keep = new Set<string>();
                for (const g of list) g.files.slice(1).forEach((f) => keep.add(f));
                setSelected(keep);
                if (!list.length) onNotify?.(t('modeltools.dupesClean'), 'success');
            } else if (!res.canceled) {
                onNotify?.(res.message || t('modeltools.opFailed'), 'error');
            }
        } catch (error: unknown) {
            // An IPC rejection must not leave the button stuck on "扫描中".
            onNotify?.(errorMessage(error) || t('modeltools.opFailed'), 'error');
        } finally {
            setScanning(false);
        }
    }, [settings, onNotify, t]);

    const toggle = (file: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(file)) next.delete(file);
            else next.add(file);
            return next;
        });
        setConfirmDelete(false);
    };

    const del = useCallback(async () => {
        if (!confirmDelete) {
            setConfirmDelete(true);
            return;
        }
        setConfirmDelete(false);
        try {
            const res = await window.electronAPI?.deleteModelDuplicates?.([...selected]);
            if (res?.ok) {
                onNotify?.(t('modeltools.deleted', { count: res.deleted }), 'success');
                void scan();
            } else {
                onNotify?.(
                    t('modeltools.deletePartial', { deleted: res?.deleted ?? 0, failed: res?.failed ?? 0 }),
                    'error'
                );
            }
        } catch (error: unknown) {
            onNotify?.(errorMessage(error) || t('modeltools.opFailed'), 'error');
        }
    }, [confirmDelete, selected, scan, onNotify, t]);

    // ── metadata ──────────────────────────────────────────────────────────────
    const [query, setQuery] = useState('');
    const [searching, setSearching] = useState(false);
    const [searched, setSearched] = useState(false);
    const [candidates, setCandidates] = useState<MetaCandidate[]>([]);
    const [searchErrors, setSearchErrors] = useState<Record<string, string>>({});
    const [picked, setPicked] = useState<MetaCandidate | null>(null);
    const [versions, setVersions] = useState<CivitaiVersion[] | null>(null);
    const [detailBusy, setDetailBusy] = useState(false);

    const search = useCallback(async () => {
        const name = query.trim() || '';
        setSearching(true);
        setSearched(false);
        setPicked(null);
        setVersions(null);
        setCandidates([]);
        setSearchErrors({});
        try {
            const res = await window.electronAPI?.searchModelMeta?.(name);
            if (res?.ok) {
                const merged: MetaCandidate[] = [];
                for (const list of Object.values(res.results || {}))
                    merged.push(...(list as MetaCandidate[]));
                setCandidates(merged);
                setSearchErrors(res.errors || {});
                setSearched(true);
            } else {
                onNotify?.(res?.message || t('modeltools.opFailed'), 'error');
            }
        } catch (error: unknown) {
            onNotify?.(errorMessage(error) || t('modeltools.opFailed'), 'error');
        } finally {
            setSearching(false);
        }
    }, [query, onNotify, t]);

    const pick = useCallback(
        async (candidate: MetaCandidate) => {
            setPicked(candidate);
            setVersions(null);
            if (candidate.source === 'civitai' && candidate.id) {
                setDetailBusy(true);
                try {
                    const res = await window.electronAPI?.getCivitaiDetail?.(candidate.id);
                    if (res?.ok) setVersions(res.versions);
                } catch (error: unknown) {
                    onNotify?.(errorMessage(error) || t('modeltools.opFailed'), 'error');
                } finally {
                    setDetailBusy(false);
                }
            }
        },
        [onNotify, t]
    );

    const saveSidecar = useCallback(
        async (candidate: MetaCandidate) => {
            const file = await window.electronAPI?.selectFile?.([
                {
                    name: 'Model',
                    extensions: ['safetensors', 'ckpt', 'pth', 'pt', 'bin', 'gguf', 'onnx']
                }
            ]);
            if (!file) return;
            const res = await window.electronAPI?.saveModelMeta?.(file, {
                source: candidate.source,
                id: candidate.id,
                name: candidate.name,
                pageUrl: candidate.pageUrl || '',
                trainedWords: versions?.[0]?.trainedWords || [],
                versions: (versions || []).slice(0, 10).map((v) => ({
                    name: v.name,
                    files: v.files.map((f) => ({ name: f.name, size: f.size }))
                }))
            });
            if (res?.ok) onNotify?.(t('modeltools.sidecarSaved', { path: res.path || '' }), 'success');
            else onNotify?.(res?.message || t('modeltools.opFailed'), 'error');
        },
        [versions, onNotify, t]
    );

    const dupTotal = groups ? groups.reduce((sum, g) => sum + g.size * (g.files.length - 1), 0) : 0;

    return (
        <div
            className={`flex h-full flex-col overflow-hidden px-6 ${compactTop ? 'pt-2' : 'pt-4'} pb-6 gap-3`}
        >
            {/* ── duplicate models ── */}
            <section className="ui-panel flex min-h-0 flex-[3] flex-col">
                <div className="flex shrink-0 items-center gap-3 px-5 py-3">
                    <ShieldAlert size={15} className="text-brandInk shrink-0" />
                    <h2 className="ui-section-title !mt-0">{t('modeltools.dupesTitle')}</h2>
                    <div className="ml-auto flex items-center gap-2">
                        {scanning && (
                            <button
                                type="button"
                                className="ui-btn-ghost px-2.5 py-1"
                                onClick={() => void window.electronAPI?.cancelModelDuplicates?.()}
                            >
                                <X size={12} />
                                {t('modeltools.cancel')}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => void scan()}
                            disabled={scanning}
                            className="ui-btn-secondary px-3 py-1.5 disabled:opacity-60"
                        >
                            <Search size={13} />
                            {scanning ? t('modeltools.scanning') : t('modeltools.scanDupes')}
                        </button>
                        {groups && selected.size > 0 && (
                            <button
                                type="button"
                                onClick={() => void del()}
                                className={`ui-btn px-3 py-1.5 rounded-lg border text-xs ${confirmDelete ? 'ui-btn-danger' : 'ui-btn-secondary'}`}
                            >
                                <Trash2 size={13} />
                                {confirmDelete
                                    ? t('modeltools.deleteConfirm')
                                    : t('modeltools.deleteSelected', {
                                          count: selected.size,
                                          size: fmtSize(
                                              [...selected].reduce((s, f) => {
                                                  const g = groups.find((gr) => gr.files.includes(f));
                                                  return s + (g ? g.size : 0);
                                              }, 0)
                                          )
                                      })}
                            </button>
                        )}
                    </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto scrollbar-default px-5 pb-3">
                    {groups === null && !scanning && (
                        <div className="py-8 text-center text-xs text-ink-faint">
                            {t('modeltools.dupesIdle')}
                        </div>
                    )}
                    {scanning && (
                        <div className="py-8 text-center text-xs text-ink-muted">
                            {t('modeltools.dupesScanningHint')}
                        </div>
                    )}
                    {groups && groups.length === 0 && (
                        <div className="py-8 text-center text-xs text-statusSuccess">
                            {t('modeltools.dupesClean')}
                        </div>
                    )}
                    {groups?.map((group) => (
                        <div key={group.hash} className="mb-2 rounded-lg border border-line px-3 py-2">
                            <div className="text-[11px] text-ink-muted">
                                {fmtSize(group.size)} × {group.files.length}
                                <span className="ml-2 font-mono text-ink-faint">
                                    {group.hash.slice(0, 12)}
                                </span>
                            </div>
                            {group.files.map((file, index) => (
                                <label
                                    key={file}
                                    className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-ink-soft"
                                >
                                    <input
                                        type="checkbox"
                                        checked={selected.has(file)}
                                        onChange={() => toggle(file)}
                                        disabled={index === 0}
                                        className="ui-checkbox"
                                    />
                                    <span className={index === 0 ? 'opacity-70' : ''} title={file}>
                                        {index === 0
                                            ? t('modeltools.keepFirst', {
                                                  file: file.split(/[\\/]/).pop() || file
                                              })
                                            : file}
                                    </span>
                                </label>
                            ))}
                        </div>
                    ))}
                    {groups && groups.length > 0 && (
                        <div className="pb-1 text-[11px] text-ink-faint">
                            {t('modeltools.dupesSummary', { groups: groups.length, size: fmtSize(dupTotal) })}
                        </div>
                    )}
                </div>
            </section>

            {/* ── metadata lookup ── */}
            <section className="ui-panel flex min-h-0 flex-[2] flex-col">
                <div className="flex shrink-0 items-center gap-3 px-5 py-3">
                    <Copy size={15} className="text-brandInk shrink-0" />
                    <h2 className="ui-section-title !mt-0">{t('modeltools.metaTitle')}</h2>
                    <div className="ml-auto flex items-center gap-2">
                        <input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') void search();
                            }}
                            placeholder={t('modeltools.metaPlaceholder')}
                            className="ui-field w-64 text-xs"
                        />
                        <button
                            type="button"
                            onClick={() => void search()}
                            disabled={searching || !query.trim()}
                            className="ui-btn-secondary px-3 py-1.5 disabled:opacity-60"
                        >
                            {searching ? t('modeltools.searching') : t('modeltools.search')}
                        </button>
                    </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto scrollbar-default px-5 pb-3">
                    {searching && (
                        <div className="py-6 text-center text-xs text-ink-muted">
                            {t('modeltools.searching')}
                        </div>
                    )}
                    {candidates.length === 0 && !picked && !searching && (
                        <div className="py-6 text-center text-xs text-ink-faint">
                            {t(searched ? 'modeltools.noCandidates' : 'modeltools.metaIdle')}
                        </div>
                    )}
                    {Object.entries(searchErrors)
                        .filter(([, msg]) => msg)
                        .map(([source, msg]) => (
                            <div key={source} className="mb-1 text-[11px] text-ink-faint">
                                {t(`modeltools.source.${source}`)}: {msg}
                            </div>
                        ))}
                    <div className="flex flex-wrap gap-2">
                        {candidates.map((c) => (
                            <button
                                key={`${c.source}-${c.id}`}
                                type="button"
                                onClick={() => void pick(c)}
                                className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${picked?.id === c.id && picked?.source === c.source ? 'border-brand bg-brandSoft' : 'border-line hover:bg-wash'}`}
                            >
                                <div className="font-medium text-ink">{c.name}</div>
                                <div className="mt-0.5 text-[10px] text-ink-faint">
                                    {t(`modeltools.source.${c.source}`)}
                                    {c.type ? ` · ${c.type}` : ''}
                                    {c.nsfw ? ' · NSFW' : ''}
                                </div>
                            </button>
                        ))}
                    </div>
                    {picked && (
                        <div className="mt-3 rounded-lg border border-line px-4 py-3">
                            <div className="flex items-center gap-2 text-xs text-ink">
                                <span className="font-medium">{picked.name}</span>
                                {picked.pageUrl && (
                                    <button
                                        type="button"
                                        className="ui-btn-ghost px-2 py-0.5 text-[11px]"
                                        onClick={() => void window.electronAPI?.openUrl?.(picked.pageUrl!)}
                                    >
                                        {t('modeltools.openPage')}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="ui-btn-secondary ml-auto px-3 py-1"
                                    onClick={() => void saveSidecar(picked)}
                                >
                                    {t('modeltools.saveSidecar')}
                                </button>
                            </div>
                            {detailBusy && (
                                <div className="mt-2 text-[11px] text-ink-muted">
                                    {t('modeltools.loadingVersions')}
                                </div>
                            )}
                            {versions && versions.length === 0 && (
                                <div className="mt-2 text-[11px] text-ink-faint">
                                    {t('modeltools.noVersions')}
                                </div>
                            )}
                            {versions?.slice(0, 5).map((v) => (
                                <div
                                    key={v.name}
                                    className="mt-2 border-t border-line-faint pt-1.5 first:border-0 first:pt-0"
                                >
                                    <div className="text-[11px] text-ink-soft">
                                        {v.name}
                                        {v.files.length > 0 && (
                                            <span className="ml-2 text-ink-faint">
                                                {v.files
                                                    .map((f) => `${f.name} (${fmtSize(f.size)})`)
                                                    .join(' · ')}
                                            </span>
                                        )}
                                    </div>
                                    {v.trainedWords.length > 0 && (
                                        <div className="mt-1 flex flex-wrap gap-1">
                                            {v.trainedWords.slice(0, 12).map((word) => (
                                                <span
                                                    key={word}
                                                    className="rounded bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] text-ink-muted"
                                                >
                                                    {word}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            ))}
                            {picked.source !== 'civitai' && (
                                <div className="mt-2 text-[11px] text-ink-faint">
                                    {t('modeltools.detailHint')}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
};

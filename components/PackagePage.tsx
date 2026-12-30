import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FileJson, Eye, Play, XCircle, Package, CheckCircle2, AlertCircle, MinusCircle } from 'lucide-react';
import {
    AppSettings,
    ManifestDiffItem,
    PackageApplyReport,
    PackagePreview,
    PackageProgressEvent
} from '../types';
import { useTranslation } from '../i18n';

interface PackagePageProps {
    settings: AppSettings;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    compactTop?: boolean;
}

const buildSample = (t: (key: string) => string) =>
    JSON.stringify(
        {
            manifest_version: 1,
            id: 'example.pack',
            name: t('package.sampleName'),
            items: [
                {
                    id: 'p1',
                    kind: 'plugin',
                    title: 'ComfyUI-Manager',
                    action: 'install',
                    url: 'https://github.com/ltdrdata/ComfyUI-Manager',
                    spec: 'https://github.com/ltdrdata/ComfyUI-Manager'
                },
                {
                    id: 'd1',
                    kind: 'dependency',
                    title: t('package.sampleDependency'),
                    packages: [{ spec: 'pillow>=10.0' }]
                }
            ]
        },
        null,
        2
    );

const STATUS_META: Record<string, { icon: typeof CheckCircle2; cls: string }> = {
    satisfied: { icon: CheckCircle2, cls: 'text-green-400' },
    to_apply: { icon: Play, cls: 'text-blue-400' },
    manual_required: { icon: AlertCircle, cls: 'text-amber-400' },
    not_applicable: { icon: MinusCircle, cls: 'text-ink-faint' }
};

export const PackagePage: React.FC<PackagePageProps> = ({ onNotify, compactTop }) => {
    const { t } = useTranslation();
    const [raw, setRaw] = useState('');
    const [preview, setPreview] = useState<PackagePreview | null>(null);
    const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
    const [report, setReport] = useState<PackageApplyReport | null>(null);
    const [progress, setProgress] = useState<PackageProgressEvent | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        return window.electronAPI?.onPackageProgress?.((event) => setProgress(event));
    }, []);

    const loadFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        setRaw(await file.text());
        setPreview(null);
        setReport(null);
        event.target.value = '';
    }, []);

    const runPreview = useCallback(async () => {
        if (!raw.trim()) {
            onNotify?.(t('package.emptyInput'), 'error');
            return;
        }
        setBusy('preview');
        setReport(null);
        try {
            const res = await window.electronAPI?.packagePreview?.(raw);
            setPreview(res || null);
            if (!res?.ok) onNotify?.(res?.message || t('package.previewFailed'), 'error');
        } finally {
            setBusy(null);
        }
    }, [raw, onNotify, t]);

    const runApply = useCallback(async () => {
        if (!raw.trim()) return;
        setBusy('apply');
        setProgress(null);
        try {
            const res = await window.electronAPI?.packageApply?.(raw);
            setReport(res || null);
            if (res?.ok)
                onNotify?.(
                    t('package.applyDone', { ok: res.succeeded || 0, fail: res.failed || 0 }),
                    res.failed ? 'error' : 'success'
                );
            else onNotify?.(res?.message || t('package.applyFailed'), 'error');
        } finally {
            setBusy(null);
        }
    }, [raw, onNotify, t]);

    const statusLabel = (status: string) => t(`package.status.${status}`);

    return (
        <div className="h-full flex flex-col overflow-y-auto scrollbar-default px-6 pb-6">
            <div className={compactTop ? 'pt-3' : 'pt-6'}>
                <div className="flex items-center gap-2 text-sm text-ink-muted">
                    <Package size={16} />
                    <span>{t('package.intro')}</span>
                </div>

                {/* Input */}
                <div className="mt-4 flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => fileRef.current?.click()}
                            className="ui-btn-secondary px-3 py-1.5"
                        >
                            <FileJson size={14} /> {t('package.loadFile')}
                        </button>
                        <button onClick={() => setRaw(buildSample(t))} className="ui-btn-ghost px-3 py-1.5">
                            {t('package.useSample')}
                        </button>
                        <input
                            ref={fileRef}
                            type="file"
                            accept=".json,application/json"
                            className="hidden"
                            onChange={loadFile}
                        />
                        <div className="flex-1" />
                        <button
                            onClick={runPreview}
                            disabled={busy !== null}
                            className="ui-btn-secondary px-3 py-1.5"
                        >
                            <Eye size={14} />{' '}
                            {busy === 'preview' ? t('package.previewing') : t('package.preview')}
                        </button>
                        <button
                            onClick={runApply}
                            disabled={busy !== null || !preview?.ok || !preview.summary?.toApply}
                            className="ui-btn-primary px-3 py-1.5"
                        >
                            <Play size={14} /> {busy === 'apply' ? t('package.applying') : t('package.apply')}
                        </button>
                    </div>
                    <textarea
                        value={raw}
                        onChange={(event) => setRaw(event.target.value)}
                        placeholder={t('package.pastePlaceholder')}
                        spellCheck={false}
                        className="ui-field h-40 resize-y font-mono text-[12px] leading-relaxed"
                    />
                </div>

                {/* Preview result */}
                {preview && !preview.ok && (
                    <div className="mt-4 flex items-start gap-2 rounded-lg border border-statusDangerBorder bg-statusDangerSoft px-4 py-3 text-sm text-statusDanger">
                        <XCircle size={16} className="mt-0.5 shrink-0" />
                        <div>
                            <div className="font-medium">{preview.code}</div>
                            <div className="text-xs mt-0.5 break-words">{preview.message}</div>
                        </div>
                    </div>
                )}

                {preview?.ok && preview.results && (
                    <div className="mt-4 flex flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-3 text-xs text-ink-muted">
                            <span className="font-medium text-ink">{preview.manifest?.name}</span>
                            <span>{t('package.itemCount', { count: preview.results.length })}</span>
                            <span className="text-green-400">
                                {t('package.satisfied')} {preview.summary?.satisfied}
                            </span>
                            <span className="text-blue-400">
                                {t('package.toApply')} {preview.summary?.toApply}
                            </span>
                            <span className="text-amber-400">
                                {t('package.manualRequired')} {preview.summary?.manualRequired}
                            </span>
                        </div>
                        <div className="rounded-lg border border-line overflow-hidden">
                            {preview.results.map((item) => (
                                <DiffRow key={item.id} item={item} label={statusLabel} />
                            ))}
                        </div>
                    </div>
                )}

                {/* Apply progress + report */}
                {busy === 'apply' && progress && (
                    <div className="mt-4 flex items-center gap-2 rounded-lg border border-line bg-surface-inset px-4 py-3 text-sm text-ink">
                        <Play size={15} className="text-blue-400 animate-pulse" />
                        <span>{progress.message}</span>
                        <span className="ml-auto text-xs text-ink-faint tabular-nums">
                            {progress.done}/{progress.total}
                        </span>
                    </div>
                )}

                {report?.ok && (
                    <div className="mt-4 rounded-lg border border-line bg-surface-card p-4">
                        <div className="text-sm font-semibold text-ink">{t('package.reportTitle')}</div>
                        <div className="mt-2 flex flex-wrap gap-4 text-xs">
                            <span className="text-green-400">
                                {t('package.succeeded')} {report.succeeded}
                            </span>
                            <span className="text-red-400">
                                {t('package.failed')} {report.failed}
                            </span>
                            <span className="text-amber-400">
                                {t('package.manualRequired')} {report.manualRequired}
                            </span>
                            <span className="text-ink-faint">
                                {t('package.skipped')} {report.skipped}
                            </span>
                        </div>
                        <div className="mt-3 flex flex-col gap-1.5">
                            {report.items?.map((item) => (
                                <div key={item.id} className="flex items-center gap-2 text-xs">
                                    <span
                                        className={`shrink-0 w-16 ${item.status === 'ok' ? 'text-green-400' : item.status === 'failed' ? 'text-red-400' : item.status === 'manual' ? 'text-amber-400' : 'text-ink-faint'}`}
                                    >
                                        {t(`package.itemStatus.${item.status}`)}
                                    </span>
                                    <span className="text-ink-soft">{item.id}</span>
                                    {item.message && (
                                        <span className="truncate text-ink-faint" title={item.message}>
                                            — {item.message}
                                        </span>
                                    )}
                                    {item.detail && (
                                        <span className="truncate text-ink-faint" title={item.detail}>
                                            — {item.detail}
                                        </span>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

const DiffRow: React.FC<{ item: ManifestDiffItem; label: (status: string) => string }> = ({
    item,
    label
}) => {
    const meta = STATUS_META[item.status] || STATUS_META.not_applicable;
    const Icon = meta.icon;
    return (
        <div className="flex items-center gap-3 border-b border-line/60 px-4 py-2.5 last:border-b-0">
            <Icon size={15} className={`shrink-0 ${meta.cls}`} />
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm text-ink">
                    <span className="font-mono text-[11px] text-ink-faint">{item.kind}</span>
                    <span className="truncate">{item.title}</span>
                </div>
                {(item.detail || item.packages) && (
                    <div className="truncate text-xs text-ink-faint">
                        {item.detail || item.packages?.join(', ')}
                    </div>
                )}
            </div>
            <span className={`shrink-0 text-xs ${meta.cls}`}>{label(item.status)}</span>
        </div>
    );
};

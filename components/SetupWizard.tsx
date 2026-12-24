import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Download,
    FolderOpen,
    Terminal,
    X,
    Loader2,
    AlertCircle,
    CheckCircle2,
    HardDriveDownload
} from 'lucide-react';
import { AppSettings, InstallProgress, InstallResult } from '../types';
import { useTranslation } from '../i18n';

interface SetupWizardProps {
    settings: AppSettings;
    onClose: () => void;
    onInstalled: (result: InstallResult) => void;
}

type Step = 'config' | 'installing' | 'done';

const PHASE_KEYS: Record<InstallProgress['phase'], string> = {
    preflight: 'install.phase.preflight',
    clone: 'install.phase.clone',
    venv: 'install.phase.venv',
    deps: 'install.phase.deps',
    finalize: 'install.phase.finalize'
};

export const SetupWizard: React.FC<SetupWizardProps> = ({ settings, onClose, onInstalled }) => {
    const { t } = useTranslation();
    const [step, setStep] = useState<Step>('config');
    const [targetDir, setTargetDir] = useState('');
    const [basePython, setBasePython] = useState('');
    const [pythonInfo, setPythonInfo] = useState<{ ok: boolean; message?: string } | null>(null);
    const [detecting, setDetecting] = useState(false);
    const [preflight, setPreflight] = useState<{ ok: boolean; message?: string; state?: string } | null>(
        null
    );
    const [percent, setPercent] = useState(0);
    const [phaseLabel, setPhaseLabel] = useState('');
    const [logLines, setLogLines] = useState<string[]>([]);
    const [result, setResult] = useState<InstallResult | null>(null);
    const logRef = useRef<HTMLDivElement>(null);
    // Keep the latest progress message so phase-label changes reflect pip's line.
    const lastMessage = useRef('');

    // Auto-detect a base interpreter on open.
    useEffect(() => {
        let cancelled = false;
        const detect = async () => {
            if (!window.electronAPI?.installDetectPython) return;
            setDetecting(true);
            const info = await window.electronAPI.installDetectPython(settings.pythonPath || undefined);
            if (cancelled) return;
            if (info.ok && info.executable) {
                setBasePython(info.executable);
                setPythonInfo({ ok: true });
            } else {
                setPythonInfo({ ok: false, message: info.message || t('install.pythonNotFound') });
            }
            setDetecting(false);
        };
        detect();
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Stream install events. Registered once; guarded by the current step.
    useEffect(() => {
        if (!window.electronAPI) return;
        const offProgress = window.electronAPI.onInstallProgress?.((progress) => {
            setPercent(progress.percent);
            lastMessage.current = progress.message || '';
            setPhaseLabel(t(PHASE_KEYS[progress.phase]) + (progress.message ? ` · ${progress.message}` : ''));
        });
        const offLog = window.electronAPI.onInstallLog?.((line) => {
            setLogLines((prev) => {
                const next = [...prev, line];
                return next.length > 300 ? next.slice(next.length - 300) : next;
            });
        });
        const offDone = window.electronAPI.onInstallDone?.((res) => {
            setResult(res);
            setStep('done');
        });
        return () => {
            offProgress?.();
            offLog?.();
            offDone?.();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
    }, [logLines]);

    const chooseDir = useCallback(async () => {
        const dir = await window.electronAPI?.selectDirectory?.();
        if (dir) {
            setTargetDir(dir);
            const check = await window.electronAPI?.installPreflight?.(dir);
            setPreflight(check ? { ok: check.ok, message: check.message, state: check.state } : null);
        }
    }, []);

    const choosePython = useCallback(async () => {
        const file = await window.electronAPI?.selectFile?.([{ name: 'python.exe', extensions: ['exe'] }]);
        if (file) {
            setBasePython(file);
            const info = await window.electronAPI?.installDetectPython?.(file);
            setPythonInfo(
                info?.ok ? { ok: true } : { ok: false, message: info?.message || t('install.pythonInvalid') }
            );
        }
    }, [t]);

    const startInstall = useCallback(async () => {
        const check = await window.electronAPI?.installPreflight?.(targetDir);
        if (!check?.ok) {
            setPreflight(
                check
                    ? { ok: false, message: check.message }
                    : { ok: false, message: t('install.preflightFailed') }
            );
            return;
        }
        setStep('installing');
        setPercent(0);
        setLogLines([]);
        setPhaseLabel(t('install.phase.preflight'));
        await window.electronAPI?.installRun?.(settings, { targetDir, basePython });
    }, [targetDir, basePython, settings, t]);

    const cancelInstall = useCallback(async () => {
        await window.electronAPI?.installCancel?.();
    }, []);

    const finish = useCallback(() => {
        if (result?.ok && result.comfyDir) {
            onInstalled(result);
        }
        onClose();
    }, [result, onInstalled, onClose]);

    const canInstall = step === 'config' && targetDir && preflight?.ok && basePython && pythonInfo?.ok;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
            onClick={step === 'installing' ? undefined : onClose}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('install.title')}
                className="w-[640px] max-w-[92vw] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in overflow-hidden"
                onClick={(event) => event.stopPropagation()}
            >
                {/* Header */}
                <div className="flex items-center gap-3 px-5 py-4 border-b border-line">
                    <span className="grid h-9 w-9 place-items-center rounded-lg bg-blue-600/15 text-blue-400">
                        <HardDriveDownload size={18} />
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="text-base font-semibold text-ink">{t('install.title')}</div>
                        <div className="text-xs text-ink-muted">{t('install.subtitle')}</div>
                    </div>
                    {step !== 'installing' && (
                        <button onClick={onClose} className="ui-icon-btn" aria-label={t('common.close')}>
                            <X size={16} />
                        </button>
                    )}
                </div>

                {/* Body */}
                {step === 'config' && (
                    <div className="px-5 py-4 flex flex-col gap-4">
                        {/* Target directory */}
                        <div className="flex flex-col gap-1.5">
                            <label className="text-sm font-medium text-ink">{t('install.targetDir')}</label>
                            <div className="flex items-center gap-2">
                                <input
                                    readOnly
                                    value={targetDir}
                                    placeholder={t('install.targetDirPlaceholder')}
                                    className="ui-field truncate"
                                />
                                <button onClick={chooseDir} className="ui-btn-secondary shrink-0 px-3 py-2">
                                    <FolderOpen size={14} />
                                    {t('install.browse')}
                                </button>
                            </div>
                            {preflight && !preflight.ok && (
                                <span className="flex items-center gap-1.5 text-xs text-statusWarning">
                                    <AlertCircle size={13} /> {preflight.message}
                                </span>
                            )}
                        </div>

                        {/* Base python */}
                        <div className="flex flex-col gap-1.5">
                            <label className="text-sm font-medium text-ink">{t('install.basePython')}</label>
                            <div className="flex items-center gap-2">
                                <input
                                    readOnly
                                    value={basePython}
                                    placeholder={
                                        detecting ? t('install.detecting') : t('install.pythonPlaceholder')
                                    }
                                    className="ui-field truncate"
                                />
                                <button
                                    onClick={choosePython}
                                    className="ui-btn-secondary shrink-0 px-3 py-2"
                                >
                                    <Terminal size={14} />
                                    {t('install.pickPython')}
                                </button>
                            </div>
                            {pythonInfo && !pythonInfo.ok && (
                                <span className="flex items-center gap-1.5 text-xs text-statusWarning">
                                    <AlertCircle size={13} /> {pythonInfo.message}{' '}
                                    {t('install.manualPickHint')}
                                </span>
                            )}
                        </div>

                        {/* Mirrors summary */}
                        <div className="rounded-lg border border-line bg-surface-inset px-4 py-3 text-xs text-ink-muted leading-relaxed">
                            {t('install.mirrorsNote')}
                            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-ink-soft">
                                <span>
                                    GitHub：{settings.useGithubMirror ? settings.githubMirrorUrl : 'direct'}
                                </span>
                                <span>
                                    PyPI：{settings.usePypiMirror ? settings.pypiMirrorUrl : 'default'}
                                </span>
                            </div>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                            <button onClick={onClose} className="ui-btn-ghost px-4 py-2">
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={startInstall}
                                disabled={!canInstall}
                                className="ui-btn-primary flex-1 px-4 py-2"
                            >
                                <Download size={14} />
                                {t('install.start')}
                            </button>
                        </div>
                    </div>
                )}

                {step === 'installing' && (
                    <div className="px-5 py-4 flex flex-col gap-3">
                        <div className="flex flex-col gap-1.5">
                            <div className="flex items-center justify-between text-xs text-ink-muted">
                                <span className="flex items-center gap-1.5">
                                    <Loader2 size={13} className="animate-spin" /> {phaseLabel}
                                </span>
                                <span className="tabular-nums">{percent}%</span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-surface-hover/60">
                                <div
                                    className="h-full bg-blue-500 transition-[width] duration-300 ease-out"
                                    style={{ width: `${percent}%` }}
                                />
                            </div>
                        </div>
                        <div
                            ref={logRef}
                            className="h-56 overflow-y-auto rounded-lg border border-line bg-black/30 p-3 font-mono text-[11px] leading-relaxed text-ink-soft whitespace-pre-wrap break-all scrollbar-default"
                        >
                            {logLines.join('\n') || t('install.waitingOutput')}
                        </div>
                        <div className="flex items-center justify-between pt-1">
                            <span className="text-xs text-ink-faint">{t('install.mayTakeWhile')}</span>
                            <button onClick={cancelInstall} className="ui-btn-danger px-4 py-2">
                                {t('install.cancel')}
                            </button>
                        </div>
                    </div>
                )}

                {step === 'done' && (
                    <div className="px-5 py-6 flex flex-col items-center gap-3 text-center">
                        {result?.ok ? (
                            <>
                                <CheckCircle2 size={40} className="text-green-400" />
                                <div className="text-base font-semibold text-ink">
                                    {t('install.doneTitle')}
                                </div>
                                <div className="text-sm text-ink-muted break-all">{result.comfyDir}</div>
                                {result.persisted === false && result.message && (
                                    <div className="mt-2 text-sm text-statusWarning max-w-[460px] break-words">
                                        {result.message}
                                    </div>
                                )}
                                <div className="mt-1 flex items-center gap-2">
                                    <button onClick={finish} className="ui-btn-primary px-5 py-2">
                                        {t('install.finish')}
                                    </button>
                                </div>
                            </>
                        ) : (
                            <>
                                <AlertCircle size={40} className="text-statusWarning" />
                                <div className="text-base font-semibold text-ink">
                                    {result?.cancelled
                                        ? t('install.cancelledTitle')
                                        : t('install.failedTitle')}
                                </div>
                                <div className="text-sm text-ink-muted max-w-[440px] break-words">
                                    {result?.message || t('install.failedUnknown')}
                                </div>
                                <div className="mt-1 flex items-center gap-2">
                                    <button onClick={onClose} className="ui-btn-ghost px-4 py-2">
                                        {t('common.close')}
                                    </button>
                                    <button
                                        onClick={() => {
                                            setStep('config');
                                            setResult(null);
                                        }}
                                        className="ui-btn-secondary px-4 py-2"
                                    >
                                        {t('install.retry')}
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

import React from 'react';
import { Download } from 'lucide-react';
import { useTranslation } from '../i18n';

interface EnvInstallPanelProps {
    pkgName: string;
    setPkgName: (value: string) => void;
    selectedVersion: string;
    setSelectedVersion: (value: string) => void;
    versions: string[];
    querying: boolean;
    installedVersion: string | null;
    busy: boolean;
    doInstall: () => void;
    doInstallWhl: () => void;
    doInstallSource: () => void;
    doCheck: () => void;
    doExport: () => void;
    doImport: () => void;
}

/** Package install selector and maintenance tool buttons in the right rail. */
export const EnvInstallPanel: React.FC<EnvInstallPanelProps> = ({
    pkgName,
    setPkgName,
    selectedVersion,
    setSelectedVersion,
    versions,
    querying,
    installedVersion,
    busy,
    doInstall,
    doInstallWhl,
    doInstallSource,
    doCheck,
    doExport,
    doImport
}) => {
    const { t } = useTranslation();
    return (
        <>
            <div className="px-4 py-1.5">
                <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-bright">
                    {t('environment.installTitle')}
                    {installedVersion && (
                        <span
                            className="ml-auto text-[11px] font-normal tabular-nums text-ink-faint"
                            title={t('environment.installedHint', { version: installedVersion })}
                        >
                            {installedVersion}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <input
                        value={pkgName}
                        onChange={(event) => setPkgName(event.target.value)}
                        placeholder={t('environment.namePlaceholder')}
                        className="ui-field h-9 min-w-0 flex-1 tabular-nums text-xs"
                        aria-label={t('environment.namePlaceholder')}
                    />
                    <button
                        onClick={doInstall}
                        disabled={!pkgName.trim() || busy}
                        className="ui-btn-primary h-9 shrink-0 px-3"
                        title={t('environment.installHint')}
                        data-tip-placement="top"
                    >
                        <Download size={13} />
                        {installedVersion ? t('environment.upgrade') : t('environment.install')}
                    </button>
                </div>
                <div className="mt-1 flex items-center gap-2">
                    <select
                        value={selectedVersion}
                        onChange={(event) => setSelectedVersion(event.target.value)}
                        className="ui-field h-9 min-w-0 flex-1 tabular-nums text-xs"
                        aria-label={t('environment.version')}
                    >
                        {querying && <option value="">{t('environment.querying')}</option>}
                        {!querying && versions.length === 0 && <option value="">—</option>}
                        {versions.map((version) => (
                            <option key={version} value={version}>
                                {version}
                            </option>
                        ))}
                    </select>
                    <button
                        onClick={doInstallWhl}
                        disabled={busy}
                        className="ui-btn-secondary h-9 shrink-0 px-2 text-[11px]"
                    >
                        {t('environment.installWhl')}
                    </button>
                    <button
                        onClick={doInstallSource}
                        disabled={busy}
                        className="ui-btn-secondary h-9 shrink-0 px-2 text-[11px]"
                    >
                        {t('environment.installSource')}
                    </button>
                </div>
            </div>

            <div className="border-t border-line/70 px-4 py-1.5">
                <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-bright">
                    {t('environment.toolsTitle')}
                </div>
                <div className="grid grid-cols-4 gap-2">
                    <button
                        onClick={doCheck}
                        disabled={busy}
                        className="ui-btn-secondary h-8 px-1 text-[11px]"
                    >
                        {t('environment.checkConflicts')}
                    </button>
                    <button
                        onClick={doExport}
                        disabled={busy}
                        className="ui-btn-secondary h-8 px-1 text-[11px]"
                    >
                        {t('environment.exportList')}
                    </button>
                    <button
                        onClick={doImport}
                        disabled={busy}
                        className="ui-btn-secondary h-8 px-1 text-[11px]"
                    >
                        {t('environment.importList')}
                    </button>
                    <button
                        onClick={() => window.electronAPI.openDirectory('ComfyUI')}
                        className="ui-btn-secondary h-8 px-1 text-[11px]"
                    >
                        {t('environment.openDir')}
                    </button>
                </div>
            </div>
        </>
    );
};

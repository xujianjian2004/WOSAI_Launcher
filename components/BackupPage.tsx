import React from 'react';
import { Archive, HardDriveDownload, HardDriveUpload, FolderSymlink, ShieldCheck, Ban } from 'lucide-react';
import { useTranslation } from '../i18n';

/**
 * Placeholder for phase P2 (backup / restore / migrate). It only states what is
 * coming, so no control here pretends to work.
 */
export const BackupPage: React.FC = () => {
    const { t } = useTranslation();

    const modes = [
        { icon: <HardDriveDownload size={16} />, title: t('backup.modeBackup'), desc: t('backup.modeBackupDesc') },
        { icon: <HardDriveUpload size={16} />, title: t('backup.modeRestore'), desc: t('backup.modeRestoreDesc') },
        { icon: <FolderSymlink size={16} />, title: t('backup.modeMigrate'), desc: t('backup.modeMigrateDesc') }
    ];

    return (
        <div className="h-full px-6 pt-4 pb-6 overflow-y-auto scrollbar-default">
            <div className="rounded-xl border border-gray-700 bg-gray-800 p-6">
                <div className="flex items-start gap-3">
                    <div className="rounded-lg bg-brand/10 p-2 text-brand">
                        <Archive size={20} />
                    </div>
                    <div className="min-w-0">
                        <h1 className="text-lg font-semibold text-gray-100">{t('backup.title')}</h1>
                        <p className="mt-1 text-sm text-gray-400">{t('backup.subtitle')}</p>
                    </div>
                </div>

                <div className="mt-5 grid gap-3 md:grid-cols-3">
                    {modes.map(mode => (
                        <div key={mode.title} className="rounded-lg border border-gray-700/70 bg-gray-900/40 p-4">
                            <div className="flex items-center gap-2 text-sm font-medium text-gray-200">
                                <span className="text-gray-400">{mode.icon}</span>
                                {mode.title}
                            </div>
                            <p className="mt-1.5 text-xs leading-5 text-gray-500">{mode.desc}</p>
                        </div>
                    ))}
                </div>

                <div className="mt-5 space-y-2 border-t border-gray-700/70 pt-4 text-xs text-gray-400">
                    <div className="flex items-start gap-2">
                        <ShieldCheck size={13} className="mt-0.5 shrink-0 text-statusSuccess" />
                        {t('backup.safetyBackup')}
                    </div>
                    <div className="flex items-start gap-2">
                        <Ban size={13} className="mt-0.5 shrink-0 text-statusWarning" />
                        {t('backup.cancelHint')}
                    </div>
                </div>

                <p className="mt-4 text-xs text-gray-500">{t('backup.comingSoon')}</p>
            </div>
        </div>
    );
};

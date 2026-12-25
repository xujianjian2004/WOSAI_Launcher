import React, { useEffect, useRef, useState } from 'react';
import { Boxes, Archive, Layers3, Package, Wand2, History } from 'lucide-react';
import { AppSettings } from '../types';
import { useTranslation } from '../i18n';
import { EnvironmentPage } from './EnvironmentPage';
import { BackupPage } from './BackupPage';
import { ModelsPage } from './ModelsPage';
import { ModelToolsPage } from './ModelToolsPage';
import { PackagePage } from './PackagePage';
import { SnapshotPage } from './SnapshotPage';

type MaintenanceTab = 'environment' | 'snapshot' | 'backup' | 'models' | 'modeltools' | 'package';

const TABS = [
    { id: 'environment' as const, labelKey: 'maintenance.environment', icon: Boxes },
    { id: 'snapshot' as const, labelKey: 'maintenance.snapshot', icon: History },
    { id: 'backup' as const, labelKey: 'maintenance.backup', icon: Archive },
    { id: 'models' as const, labelKey: 'maintenance.models', icon: Layers3 },
    { id: 'modeltools' as const, labelKey: 'maintenance.modeltools', icon: Wand2 },
    { id: 'package' as const, labelKey: 'maintenance.package', icon: Package }
];

const STORAGE_KEY = 'launcher_maintenance_tab';

/**
 * Environment and backup are both "make the install healthy again" work, so
 * they share one sidebar slot and switch with a tab strip instead of competing
 * for space in a six icon column.
 */
export const MaintenancePage: React.FC<{
    settings: AppSettings;
    onSaveSettings: (settings: AppSettings) => void;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    onOpenSettings: () => void;
}> = ({ settings, onSaveSettings, onNotify, onOpenSettings }) => {
    const { t } = useTranslation();
    const [tab, setTab] = useState<MaintenanceTab>(() => {
        const saved = localStorage.getItem(STORAGE_KEY);
        return TABS.some((item) => item.id === saved) ? (saved as MaintenanceTab) : 'environment';
    });
    const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
    const [thumb, setThumb] = useState({ left: 0, width: 0 });

    useEffect(() => {
        localStorage.setItem(STORAGE_KEY, tab);
        const measure = () => {
            const index = TABS.findIndex((item) => item.id === tab);
            const element = tabRefs.current[index];
            if (element) setThumb({ left: element.offsetLeft, width: element.offsetWidth });
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [tab]);

    return (
        <div className="h-full flex flex-col overflow-hidden">
            <div className="shrink-0 px-6 pt-4">
                <div className="ui-tabs" role="tablist" aria-label={t('maintenance.title')}>
                    <span
                        aria-hidden
                        className="ui-tab-thumb"
                        style={
                            {
                                '--tab-left': `${thumb.left}px`,
                                '--tab-width': `${thumb.width}px`,
                                opacity: thumb.width ? 1 : 0
                            } as React.CSSProperties
                        }
                    />
                    {TABS.map((item, index) => {
                        const Icon = item.icon;
                        return (
                            <button
                                key={item.id}
                                role="tab"
                                aria-selected={tab === item.id}
                                ref={(element) => {
                                    tabRefs.current[index] = element;
                                }}
                                onClick={() => setTab(item.id)}
                                className={`ui-tab ${tab === item.id ? 'is-active' : ''}`}
                            >
                                <Icon size={14} />
                                {t(item.labelKey)}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="min-h-0 flex-1">
                {tab === 'environment' ? (
                    <EnvironmentPage
                        settings={settings}
                        onSaveSettings={onSaveSettings}
                        onNotify={onNotify}
                        onOpenSettings={onOpenSettings}
                        compactTop
                    />
                ) : tab === 'snapshot' ? (
                    <SnapshotPage
                        settings={settings}
                        onSaveSettings={onSaveSettings}
                        onNotify={onNotify}
                        onOpenSettings={onOpenSettings}
                        compactTop
                    />
                ) : tab === 'backup' ? (
                    <BackupPage settings={settings} onNotify={onNotify} compactTop />
                ) : tab === 'models' ? (
                    <ModelsPage
                        settings={settings}
                        onSaveSettings={onSaveSettings}
                        onNotify={onNotify}
                        onOpenSettings={onOpenSettings}
                        compactTop
                    />
                ) : tab === 'modeltools' ? (
                    <ModelToolsPage settings={settings} onNotify={onNotify} compactTop />
                ) : (
                    <PackagePage settings={settings} onNotify={onNotify} compactTop />
                )}
            </div>
        </div>
    );
};

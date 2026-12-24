import React from 'react';
import { AppSettings } from '../types';
import { useTranslation } from '../i18n';
import { PSBridgeSettings } from './PSBridgeSettings';

interface ResourcesPageProps {
    settings: AppSettings;
    onViewLogs?: () => void;
}

/**
 * Resources holds the things that get installed next to ComfyUI rather than
 * launcher preferences, so the WOSAI-ComfyUI plugin lives here instead of inside
 * the settings form where it read like another checkbox.
 */
export const ResourcesPage: React.FC<ResourcesPageProps> = ({ settings, onViewLogs }) => {
    const { t } = useTranslation();

    return (
        <div className="h-full overflow-y-auto scrollbar-default px-6 pt-4 pb-6">
            <div className="flex items-baseline gap-3">
                <h1 className="ui-page-title">{t('resources.title')}</h1>
                <span className="text-xs text-ink-faint">{t('resources.subtitle')}</span>
            </div>

            <PSBridgeSettings settings={settings} onViewLogs={onViewLogs} />
        </div>
    );
};

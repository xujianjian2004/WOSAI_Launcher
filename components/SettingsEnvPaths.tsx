import React from 'react';
import { Folder } from 'lucide-react';
import { useTranslation } from '../i18n';
import { AppSettings } from '../types';
import { LaunchPreset, EMPTY_PRESET } from '../services/launchPreset';
import { LaunchPresetPanel } from './SettingsPanels';

interface SettingsEnvPathsProps {
    formData: AppSettings;
    handleChange: (field: keyof AppSettings, value: string | boolean | LaunchPreset | null) => void;
    handleSelectFile: (field: 'pythonPath' | 'gitPath') => void;
}

/** Interpreter overrides and launch arguments shown under the Environment tab. */
export const SettingsEnvPaths: React.FC<SettingsEnvPathsProps> = ({
    formData,
    handleChange,
    handleSelectFile
}) => {
    const { t } = useTranslation();
    return (
        <>
            <div className="ui-row">
                <div className="ui-row-label">
                    <div className="ui-row-title">{t('settings.pythonPath')}</div>
                    <div className="ui-row-desc">{t('settings.pythonPathDesc')}</div>
                </div>
                <div className="ui-row-control">
                    <input
                        type="text"
                        value={formData.pythonPath}
                        onChange={(e) => handleChange('pythonPath', e.target.value)}
                        className="ui-field"
                        placeholder=""
                        aria-label={t('settings.pythonPath')}
                    />
                    <button
                        type="button"
                        onClick={() => handleSelectFile('pythonPath')}
                        className="ui-icon-btn"
                        title={t('settings.pythonPath')}
                        data-tip-placement="top"
                        aria-label={t('settings.pythonPath')}
                    >
                        <Folder size={16} />
                    </button>
                </div>
            </div>

            <div className="ui-row">
                <div className="ui-row-label">
                    <div className="ui-row-title">{t('settings.gitPathOverride')}</div>
                    <div className="ui-row-desc">{t('settings.gitPathDesc')}</div>
                </div>
                <div className="ui-row-control">
                    <input
                        type="text"
                        value={formData.gitPath}
                        onChange={(e) => handleChange('gitPath', e.target.value)}
                        className="ui-field"
                        placeholder=""
                        aria-label={t('settings.gitPathOverride')}
                    />
                    <button
                        type="button"
                        onClick={() => handleSelectFile('gitPath')}
                        className="ui-icon-btn"
                        title={t('settings.gitPathOverride')}
                        data-tip-placement="top"
                        aria-label={t('settings.gitPathOverride')}
                    >
                        <Folder size={16} />
                    </button>
                </div>
            </div>

            {/* Launch args belong with the environment they
                                start, so they sit right under its paths. */}
            <h2 className="ui-section-title mt-3">{t('settings.launchArgs')}</h2>
            <div className="ui-panel">
                <div className="ui-row">
                    <div className="ui-row-label">
                        <div className="ui-row-title">{t('settings.customArgs')}</div>
                        <div className="ui-row-desc">{t('settings.customArgsDesc')}</div>
                    </div>
                    <div className="ui-row-control">
                        <input
                            type="text"
                            value={formData.customArgs}
                            onChange={(e) => handleChange('customArgs', e.target.value)}
                            className="ui-field tabular-nums"
                            placeholder={t('settings.customArgsDesc')}
                            aria-label={t('settings.customArgs')}
                        />
                    </div>
                </div>
                <LaunchPresetPanel
                    preset={formData.launchPreset ?? EMPTY_PRESET}
                    customArgs={formData.customArgs}
                    onChange={(next) => handleChange('launchPreset', next)}
                />
            </div>
        </>
    );
};

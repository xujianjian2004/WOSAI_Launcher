import React from 'react';
import { HardDrive } from 'lucide-react';
import { HardwareDisk } from '../types';
import { useTranslation } from '../i18n';
import { gb, diskMediaLabel } from './HardwareTile';

interface HardwareDiskTileProps {
    disks: HardwareDisk[];
    /** The active environment's own drive, tagged and warm-coloured. */
    homeDisk: HardwareDisk | null;
    /** 首次采样尚未返回。 */
    loading?: boolean;
}

/**
 * Disks: one bar row per mountable drive. The pack's own drive is tagged and
 * warm-coloured; more than four drives fold into two columns so the tile
 * stays short.
 */
export const HardwareDiskTile: React.FC<HardwareDiskTileProps> = ({ disks, homeDisk, loading = false }) => {
    const { t } = useTranslation();

    return (
        <div className="h-full min-w-0 rounded-lg border border-line/60 bg-surface-page/50 px-3 py-2">
            <div className="flex items-center gap-1 text-[11px] text-ink-muted">
                <HardDrive size={12} className="shrink-0 text-ink-faint" />
                <span className="truncate">{t('hardware.disk')}</span>
            </div>
            {disks.length > 0 ? (
                <div
                    className={`mt-1 grid gap-x-4 gap-y-1 ${disks.length > 4 ? 'grid-cols-2' : 'grid-cols-1'}`}
                >
                    {disks.map((d) => {
                        const home = homeDisk ? d.path === homeDisk.path : false;
                        const media = diskMediaLabel(d.mediaType);
                        const title = [
                            d.path,
                            d.model,
                            media,
                            d.busType,
                            `${gb(d.used)} / ${gb(d.total)} GB`,
                            `${t('hardware.free')} ${gb(Math.max(d.total - d.used, 0))} GB`
                        ]
                            .filter(Boolean)
                            .join(' · ');
                        return (
                            <div key={d.path} className="min-w-0" title={title}>
                                <div className="flex items-baseline justify-between gap-2 text-[11px]">
                                    <span
                                        className={`flex min-w-0 items-center gap-1 ${home ? 'text-ink' : 'text-ink-soft'}`}
                                    >
                                        <span className="shrink-0 tabular-nums font-medium">{d.path}</span>
                                        {media && (
                                            <span className="shrink-0 rounded-sm bg-surface-hover px-1 py-px text-[9px] font-semibold leading-none text-ink-muted">
                                                {media}
                                            </span>
                                        )}
                                    </span>
                                    <span className="shrink-0 tabular-nums text-ink-faint">{d.percent}%</span>
                                </div>
                                <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-surface-hover/70">
                                    <div
                                        className={`h-full rounded-full transition-[width] duration-500 ease-out ${home ? 'bg-amber-500' : 'bg-gray-500/80'}`}
                                        style={{ width: `${Math.min(Math.max(d.percent, 0), 100)}%` }}
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className={`mt-1 text-xs ${loading ? 'animate-pulse text-ink-faint' : 'text-ink-soft'}`}>
                    {loading ? t('hardware.detecting') : '—'}
                </div>
            )}
        </div>
    );
};

import React from 'react';
import { CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';
import type { VersionInfo } from '../types';
import { commitUrl, type RepoInfo } from '../services/githubService';
import { useTranslation } from '../i18n';

/**
 * One commit row in the kernel version table. Memoised: the dev list can hold
 * thousands of commits and unrelated state changes (switching, log entries)
 * must not re-render rows.
 */
export const VersionRow = React.memo(function VersionRow({
    ver,
    isCurrent,
    repoInfo,
    onUpdate,
    disabled,
    switching
}: {
    ver: VersionInfo;
    isCurrent: boolean;
    repoInfo: RepoInfo | null;
    onUpdate: (version: VersionInfo) => void;
    disabled: boolean;
    switching: boolean;
}) {
    const { t } = useTranslation();
    const isLinkable = !!ver.fullId && ver.id !== 'Error';

    return (
        <tr
            className={`border-b border-line-faint transition-colors text-sm group ${isCurrent ? 'bg-statusSuccessSoft hover:bg-statusSuccessStrong' : 'hover:bg-wash'}`}
        >
            <td className="py-3 pl-4 tabular-nums">
                {isLinkable ? (
                    <a
                        href={commitUrl(repoInfo, ver.fullId || ver.id)}
                        target="_blank"
                        rel="noreferrer"
                        className={`flex items-center gap-1 hover:underline ${isCurrent ? 'text-statusSuccessInk font-bold' : 'text-brandInk'}`}
                    >
                        {ver.id}{' '}
                        <ExternalLink
                            size={10}
                            className="opacity-0 group-hover:opacity-100 transition-opacity"
                        />
                    </a>
                ) : (
                    <span className="flex items-center gap-2 text-red-400">{ver.id}</span>
                )}
            </td>
            <td className={`py-3 pr-4 ${isCurrent ? 'text-statusSuccessInk' : 'text-ink-soft'}`}>
                {/* The message itself is upstream git data (whatever language the
                    ComfyUI authors wrote it in) — only the label follows the UI. */}
                <div
                    className="truncate"
                    title={ver.message ? `${t('versions.tipCommit')}: ${ver.message}` : undefined}
                >
                    {ver.message}
                </div>
            </td>
            <td
                className={`truncate py-3 tabular-nums text-xs ${isCurrent ? 'text-statusSuccessInk' : 'text-ink-muted'}`}
                title={ver.date ? `${t('versions.tipDate')}: ${ver.date}` : undefined}
            >
                {ver.date}
            </td>
            <td className="py-3 text-center pr-2">
                {isCurrent ? (
                    <CheckCircle2 size={18} className="text-statusSuccessInk mx-auto" />
                ) : switching ? (
                    <span className="inline-flex items-center gap-1 text-xs text-yellow-400 animate-fade-in">
                        <Loader2 size={13} className="animate-spin" /> {t('versions.switching')}
                    </span>
                ) : (
                    <button
                        onClick={() => onUpdate(ver)}
                        disabled={disabled || !isLinkable}
                        className={`px-3 py-1 border rounded text-xs mx-auto w-16 transition-[background-color,border-color,color,transform] duration-150 active:scale-95 ${
                            disabled || !isLinkable
                                ? 'border-line text-ink-fainter cursor-not-allowed'
                                : 'border-line-strong text-ink-muted hover:text-ink-bright hover:bg-wash'
                        }`}
                    >
                        {t('versions.switch')}
                    </button>
                )}
            </td>
        </tr>
    );
});

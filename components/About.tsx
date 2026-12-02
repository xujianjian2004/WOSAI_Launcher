import React, { useState } from 'react';
import { ChevronRight, Heart, MessageCircle, MessageSquare, Tv } from 'lucide-react';
import { GithubMark } from './icons/GithubMark';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';

interface AboutProps {
    version?: string;
}

/** The agreement list is numbered in the copy itself. */
const TERMS = Array.from({ length: 10 }, (_, i) => String(i + 1));

const openLink = (url: string) => {
    if (window.electronAPI) {
        window.electronAPI.openUrl(url);
    } else {
        window.open(url, '_blank');
    }
};

/**
 * About answers "what is this and who made it", so it borrows the launcher's
 * own artwork instead of introducing a second visual language, and keeps the
 * community links in one row the way a release page would.
 */
export const About: React.FC<AboutProps> = ({ version }) => {
    const { t } = useTranslation();
    const { banner } = useTheme();
    const [qr, setQr] = useState<string | null>(null);

    // Cards either open a page or, for the QQ/WeChat groups, reveal a code.
    const cards = [
        {
            id: 'github',
            icon: <GithubMark size={18} />,
            name: t('about.cards.github.name'),
            handle: t('about.cards.github.handle'),
            url: 'https://github.com/xujianjian2004',
        },
        {
            id: 'bilibili',
            icon: <Tv size={18} />,
            name: t('about.cards.bilibili.name'),
            handle: t('about.cards.bilibili.handle'),
            url: 'https://space.bilibili.com/343804503',
        },
        {
            id: 'qq',
            icon: <MessageCircle size={18} />,
            name: t('about.cards.qq.name'),
            handle: t('about.cards.qq.handle'),
            qr: './QQ群.webp',
        },
        {
            id: 'wechat',
            icon: <MessageSquare size={18} />,
            name: t('about.cards.wechat.name'),
            handle: t('about.cards.wechat.handle'),
            qr: './微信号.webp',
        },
        {
            id: 'xiaohongshu',
            icon: <Heart size={18} />,
            name: t('about.cards.xiaohongshu.name'),
            handle: t('about.cards.xiaohongshu.handle'),
            url: 'https://www.xiaohongshu.com/user/profile/5caff9bb0000000011014602',
        },
    ];

    // The banner absorbs whatever height is left over, so the agreement needs no
    // scrolling; if a locale's copy ever outgrows the window, the column scrolls
    // rather than clipping the last clause.
    return (
        <div className="h-full overflow-y-auto scrollbar-default">
            <div className="mx-auto flex h-full min-h-full w-full max-w-[1040px] flex-col px-8 pb-6 pt-4">
                {/* No page heading: the rail already says 关于, and the room is
                    better spent keeping the agreement on one screen. */}
                <div className="min-h-[104px] max-h-[280px] flex-1 overflow-hidden rounded-xl border border-gray-700 bg-gray-800">
                    <img
                        src={banner}
                        alt=""
                        className="h-full w-full object-cover"
                        style={{ objectPosition: '50% 86%' }}
                        onError={(event) => { (event.currentTarget as HTMLImageElement).style.opacity = '0'; }}
                    />
                </div>

                <div className="mt-5 shrink-0 flex flex-col items-center text-center">
                    <div className="text-2xl font-semibold tracking-wide text-gray-100">{t('app.title')}</div>
                    {version && (
                        <div className="mt-1 text-sm tabular-nums text-gray-400">V{version}</div>
                    )}
                    <div className="mt-1 text-sm text-gray-400">{t('about.publisher')}</div>
                </div>

                <div className="mt-5 grid shrink-0 grid-cols-5 gap-2.5">
                    {cards.map((card) => (
                        <div key={card.id} className="relative">
                            <button
                                type="button"
                                onClick={() => {
                                    if (card.url) openLink(card.url);
                                    else setQr(qr === card.id ? null : card.id);
                                }}
                                onMouseEnter={() => card.qr && setQr(card.id)}
                                onMouseLeave={() => card.qr && setQr(null)}
                                onFocus={() => card.qr && setQr(card.id)}
                                onBlur={() => card.qr && setQr(null)}
                                title={card.qr ? t('about.qrHint') : card.url}
                                className="flex w-full items-center gap-2.5 rounded-lg border border-gray-700 bg-gray-800 px-3 py-3 text-left transition-[background-color,border-color] duration-150 hover:border-brand hover:bg-wash"
                            >
                                <span className="shrink-0 text-gray-400">{card.icon}</span>
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm text-gray-200">{card.name}</span>
                                    <span className="block truncate text-xs text-gray-500">{card.handle}</span>
                                </span>
                                {!card.qr && <ChevronRight size={13} className="shrink-0 text-gray-500" />}
                            </button>

                            {/* Below the card, never above it: up there the
                                code would cover the product name and version. */}
                            {card.qr && qr === card.id && (
                                <div className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 w-[120px] -translate-x-1/2 rounded-lg border border-gray-600 bg-white p-1.5 shadow-xl">
                                    <img src={card.qr} alt={card.name} className="h-[104px] w-[104px] object-contain" />
                                    <div className="mt-1 text-center text-[10px] text-gray-600">{card.name}</div>
                                </div>
                            )}
                        </div>
                    ))}
                </div>

                <section className="mt-5 shrink-0">
                    <h2 className="ui-section-title">{t('about.termsTitle')}</h2>
                    <div className="ui-panel px-5 py-3.5 text-[13px] leading-[21px] text-gray-300">
                        <p>{t('about.termsIntro')}</p>
                        <div className="mt-2 grid grid-cols-2 gap-x-8">
                            <ol className="list-decimal space-y-0.5 pl-5">
                                {TERMS.slice(0, 5).map((n) => (
                                    <li key={n}>{t(`about.terms.${n}`)}</li>
                                ))}
                            </ol>
                            <ol start={6} className="list-decimal space-y-0.5 pl-5">
                                {TERMS.slice(5).map((n) => (
                                    <li key={n}>{t(`about.terms.${n}`)}</li>
                                ))}
                            </ol>
                        </div>
                        <p className="mt-3">{t('about.termsLiability')}</p>
                    </div>
                    <div className="mt-6 text-center text-xs text-gray-500">{t('about.copyright')}</div>
                </section>
            </div>
        </div>
    );
};
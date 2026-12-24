import React, { useEffect, useState } from 'react';
import { ChevronRight, Coffee, Heart, MessageCircle, MessageSquare, Tv, X } from 'lucide-react';
import { GithubMark } from './icons/GithubMark';
import { UpdateSection } from './UpdateSection';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';

interface AboutProps {
    version?: string;
}

/** 法律声明 clause keys; the visible numbering comes from the ordered lists. */
const TERMS = Array.from({ length: 6 }, (_, i) => String(i + 1));

const openLink = (url: string) => {
    if (window.electronAPI) {
        window.electronAPI.openUrl(url);
    } else {
        window.open(url, '_blank');
    }
};

type AboutCard = {
    id: string;
    icon: React.ReactNode;
    name: string;
    handle: string;
    url?: string;
    qr?: string;
    /** Click opens a centered lightbox instead of a hover tray. Used for the
     *  composite sponsor image, which is too dense for a thumbnail and too tall
     *  to drop cleanly beside the card — a fixed, viewport-capped overlay always
     *  shows it in full. */
    lightbox?: boolean;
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
    const [lightbox, setLightbox] = useState<string | null>(null);

    // Close the sponsor lightbox on Escape while it is open.
    useEffect(() => {
        if (!lightbox) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setLightbox(null);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [lightbox]);

    // Cards either open a page or, for the QQ/WeChat groups, reveal a code.
    const cards: AboutCard[] = [
        {
            id: 'bilibili',
            icon: <Tv size={18} />,
            name: t('about.cards.bilibili.name'),
            handle: t('about.cards.bilibili.handle'),
            url: 'https://space.bilibili.com/343804503',
            qr: './bilibili.webp'
        },
        {
            id: 'qq',
            icon: <MessageCircle size={18} />,
            name: t('about.cards.qq.name'),
            handle: t('about.cards.qq.handle'),
            qr: './qq-group.webp'
        },
        {
            id: 'wechat',
            icon: <MessageSquare size={18} />,
            name: t('about.cards.wechat.name'),
            handle: t('about.cards.wechat.handle'),
            qr: './wechat.webp'
        },
        {
            id: 'xiaohongshu',
            icon: <Heart size={18} />,
            name: t('about.cards.xiaohongshu.name'),
            handle: t('about.cards.xiaohongshu.handle'),
            url: 'https://www.xiaohongshu.com/user/profile/5caff9bb0000000011014602',
            qr: './xiaohongshu.webp'
        },
        {
            id: 'sponsor',
            icon: <Coffee size={18} />,
            name: t('about.cards.sponsor.name'),
            handle: t('about.cards.sponsor.handle'),
            qr: './sponsor.webp',
            lightbox: true
        }
    ];

    // The banner absorbs whatever height is left over, so the legal notice needs
    // no scrolling; if a locale's copy ever outgrows the window, the column
    // scrolls rather than clipping the last clause.
    return (
        <div className="h-full overflow-y-auto scrollbar-default">
            <div className="mx-auto flex h-full min-h-full w-full max-w-[1040px] flex-col px-8 pb-6 pt-4">
                {/* No page heading: the rail already says 关于, and the room is
                    better spent keeping the legal notice on one screen. */}
                <div className="min-h-[104px] max-h-[280px] flex-1 overflow-hidden rounded-xl border border-line bg-surface-card">
                    <img
                        src={banner}
                        alt=""
                        className="h-full w-full object-cover"
                        style={{ objectPosition: '50% 86%' }}
                        onError={(event) => {
                            (event.currentTarget as HTMLImageElement).style.opacity = '0';
                        }}
                    />
                </div>

                <div className="mt-5 shrink-0 flex flex-col items-center text-center">
                    <div className="text-2xl font-semibold tracking-wide text-ink-bright">
                        {t('app.title')}
                    </div>
                    {version && <div className="mt-1 text-sm tabular-nums text-ink-muted">V{version}</div>}
                    <div className="mt-1 flex items-center justify-center gap-2 text-sm text-ink-muted">
                        <span>{t('about.publisher')}</span>
                        <button
                            type="button"
                            onClick={() => openLink('https://github.com/xujianjian2004/WOSAI_Launcher')}
                            className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-brand"
                        >
                            <GithubMark size={13} />
                            <span>{t('about.repoLink')}</span>
                        </button>
                    </div>
                </div>

                <UpdateSection version={version} />

                <div className="mt-5 grid shrink-0 grid-cols-5 gap-2.5">
                    {cards.map((card) => (
                        <div key={card.id} className="relative">
                            <button
                                type="button"
                                onClick={() => {
                                    if (card.url) openLink(card.url);
                                    else if (card.qr) setLightbox(card.id);
                                }}
                                onMouseEnter={() => card.qr && setQr(card.id)}
                                onMouseLeave={() => card.qr && setQr(null)}
                                onFocus={() => card.qr && setQr(card.id)}
                                onBlur={() => card.qr && setQr(null)}
                                className="flex w-full items-center gap-2.5 rounded-lg border border-line bg-surface-card px-3 py-3 text-left transition-[background-color,border-color] duration-150 hover:border-brand hover:bg-wash"
                            >
                                <span className="shrink-0 text-ink-muted">{card.icon}</span>
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm text-ink">{card.name}</span>
                                    <span className="block truncate text-xs text-ink-faint">
                                        {card.handle}
                                    </span>
                                </span>
                                {(card.url || card.qr) && (
                                    <ChevronRight size={13} className="shrink-0 text-ink-faint" />
                                )}
                            </button>

                            {/* Hover preview, opening upward so it never covers the
                                legal notice. Single QRs use a fixed thumbnail; the
                                composite sponsor image is capped to the viewport and
                                also opens full-size on click (lightbox below). */}
                            {card.qr && qr === card.id && (
                                <div
                                    className={`pointer-events-none absolute bottom-full z-20 mb-2 rounded-xl border border-line-strong bg-surface-card/75 p-2 shadow-2xl backdrop-blur-lg ${card.lightbox ? 'right-0 w-auto max-w-[80vw]' : 'left-1/2 w-[160px] -translate-x-1/2'}`}
                                >
                                    <img
                                        src={card.qr}
                                        alt={card.name}
                                        className={`block ${card.lightbox ? 'h-auto max-h-[44vh] w-auto object-contain' : 'w-full'}`}
                                    />
                                </div>
                            )}
                        </div>
                    ))}
                </div>

                <section className="mt-5 shrink-0">
                    <h2 className="ui-section-title">{t('about.termsTitle')}</h2>
                    <div className="ui-panel px-5 py-3.5 text-[13px] leading-[21px] text-ink-soft">
                        <div className="grid grid-cols-2 gap-x-8">
                            <ol className="list-decimal space-y-0.5 pl-5">
                                {TERMS.slice(0, Math.ceil(TERMS.length / 2)).map((n) => (
                                    <li key={n}>{t(`about.terms.${n}`)}</li>
                                ))}
                            </ol>
                            <ol
                                start={Math.ceil(TERMS.length / 2) + 1}
                                className="list-decimal space-y-0.5 pl-5"
                            >
                                {TERMS.slice(Math.ceil(TERMS.length / 2)).map((n) => (
                                    <li key={n}>{t(`about.terms.${n}`)}</li>
                                ))}
                            </ol>
                        </div>
                    </div>
                    <div className="mt-6 text-center text-xs text-ink-faint">{t('about.copyright')}</div>
                </section>
            </div>

            {/* Sponsor lightbox: fixed + centered, image capped to the viewport,
                so the composite QR is always shown in full and never clipped. */}
            {lightbox &&
                (() => {
                    const card = cards.find((c) => c.id === lightbox);
                    if (!card?.qr) return null;
                    return (
                        <div
                            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 animate-backdrop-in"
                            role="dialog"
                            aria-modal="true"
                            aria-label={card.name}
                            onClick={() => setLightbox(null)}
                        >
                            <div
                                className="relative rounded-xl border border-line-strong bg-surface-card p-3 shadow-2xl animate-pop"
                                onClick={(event) => event.stopPropagation()}
                            >
                                <img
                                    src={card.qr}
                                    alt={card.name}
                                    className="block max-h-[82vh] max-w-[88vw] w-auto object-contain"
                                />
                                <button
                                    type="button"
                                    onClick={() => setLightbox(null)}
                                    aria-label={t('common.close')}
                                    className="absolute -right-3 -top-3 flex h-8 w-8 items-center justify-center rounded-full border border-line-strong bg-surface-card text-ink-muted shadow-lg transition-colors duration-150 hover:text-ink-bright"
                                >
                                    <X size={16} />
                                </button>
                            </div>
                        </div>
                    );
                })()}
        </div>
    );
};

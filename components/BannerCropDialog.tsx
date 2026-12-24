import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Crop, RotateCcw, X } from 'lucide-react';
import { useTranslation } from '../i18n';

// The bundled theme banners are 2010x720; exporting at the same size keeps a
// custom image pixel-identical in how the hero crops it at any window width.
const OUT_W = 2010;
const OUT_H = 720;
// banner-service caps the stored file at 4MB; base64 inflates by 4/3.
const MAX_DATA_URL = 64 + Math.ceil((4 * 1024 * 1024 * 4) / 3);

const clampOffset = (value: number, displayed: number, box: number) =>
    Math.min(0, Math.max(box - displayed, value));

/**
 * Crop dialog for the custom hero banner: the picked image cover-fits the
 * 2010:720 frame, the user drags to reposition and zooms with the wheel, the
 * slider or a reset. The frame IS the final banner (live preview by design),
 * and confirming exports the visible region through a canvas at full size.
 * Pure pointer/CSS state — no timers, no animation loops.
 */
export const BannerCropDialog: React.FC<{
    source: string;
    onCancel: () => void;
    onApply: (dataUrl: string) => void | Promise<void>;
}> = ({ source, onCancel, onApply }) => {
    const { t } = useTranslation();
    const boxRef = useRef<HTMLDivElement | null>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);
    const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
    const [box, setBox] = useState({ w: 0, h: 0 });
    const [natural, setNatural] = useState({ w: 0, h: 0 });
    const [zoom, setZoom] = useState(1);
    const [offset, setOffset] = useState({ x: 0, y: 0 });
    const [dragging, setDragging] = useState(false);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    const cover = box.w && natural.w ? Math.max(box.w / natural.w, box.h / natural.h) : 1;
    const dispW = natural.w * cover * zoom;
    const dispH = natural.h * cover * zoom;

    // The frame follows the dialog width; measure it so the maths stays exact.
    useLayoutEffect(() => {
        const el = boxRef.current;
        if (!el) return;
        const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    // Centre the cover-fitted image on first paint and whenever the geometry
    // changes. Zoom is deliberately NOT a dependency: wheel zoom anchors on the
    // cursor instead of jumping back to centre.
    useEffect(() => {
        if (!box.w || !natural.w) return;
        setOffset({
            x: clampOffset((box.w - dispW) / 2, dispW, box.w),
            y: clampOffset((box.h - dispH) / 2, dispH, box.h)
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [box.w, box.h, natural.w, natural.h]);

    const applyZoom = useCallback(
        (next: number, anchorX?: number, anchorY?: number) => {
            const nz = Math.min(4, Math.max(1, next));
            setZoom((previous) => {
                if (nz === previous) return previous;
                setOffset((current) => {
                    const ax = anchorX ?? box.w / 2;
                    const ay = anchorY ?? box.h / 2;
                    const k = nz / previous;
                    return {
                        x: clampOffset(ax - (ax - current.x) * k, natural.w * cover * nz, box.w),
                        y: clampOffset(ay - (ay - current.y) * k, natural.h * cover * nz, box.h)
                    };
                });
                return nz;
            });
        },
        [box, cover, natural]
    );

    // Native wheel listener: React's onWheel may register passive, and the
    // page behind the dialog must not scroll while zooming the crop.
    useEffect(() => {
        const el = boxRef.current;
        if (!el) return;
        const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            const rect = el.getBoundingClientRect();
            applyZoom(
                zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12),
                event.clientX - rect.left,
                event.clientY - rect.top
            );
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [applyZoom, zoom]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onCancel();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onCancel]);

    const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        // Only the primary button (or touch/pen contact) starts a pan; otherwise
        // a right-click to open the context menu would silently drag the image.
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y };
        setDragging(true);
    };
    const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        const start = drag.current;
        if (!start) return;
        setOffset({
            x: clampOffset(start.ox + event.clientX - start.x, dispW, box.w),
            y: clampOffset(start.oy + event.clientY - start.y, dispH, box.h)
        });
    };
    const endDrag = () => {
        drag.current = null;
        setDragging(false);
    };

    const confirm = () => {
        const img = imgRef.current;
        if (!img || !box.w || !natural.w || busy) return;
        setBusy(true);
        setFailed(false);
        try {
            const k = cover * zoom;
            const canvas = document.createElement('canvas');
            canvas.width = OUT_W;
            canvas.height = OUT_H;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('canvas unavailable');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, -offset.x / k, -offset.y / k, box.w / k, box.h / k, 0, 0, OUT_W, OUT_H);
            // Keep PNG sources lossless unless the payload would bust the cap.
            const isPng = source.startsWith('data:image/png');
            let out = canvas.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.92);
            if (out.length > MAX_DATA_URL) out = canvas.toDataURL('image/jpeg', 0.92);
            void onApply(out);
        } catch (_error) {
            setFailed(true);
            setBusy(false);
        }
    };

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
            onClick={onCancel}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('appearance.cropTitle')}
                className="w-[min(780px,94vw)] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex items-center justify-between border-b border-line px-5 py-3">
                    <div className="flex items-center gap-2 font-semibold text-ink-bright">
                        <Crop size={15} />
                        {t('appearance.cropTitle')}
                    </div>
                    <button
                        onClick={onCancel}
                        className="text-ink-faint transition-colors hover:text-ink-soft"
                        aria-label="close"
                    >
                        <X size={16} />
                    </button>
                </div>
                <div className="px-5 py-4">
                    <div
                        ref={boxRef}
                        data-crop-box="true"
                        className={`relative w-full select-none overflow-hidden rounded-lg border border-line bg-black/40 ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                        style={{ aspectRatio: `${OUT_W} / ${OUT_H}`, touchAction: 'none' }}
                        onPointerDown={onPointerDown}
                        onPointerMove={onPointerMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        onLostPointerCapture={endDrag}
                    >
                        <img
                            ref={imgRef}
                            src={source}
                            alt=""
                            draggable={false}
                            onLoad={(event) => {
                                const el = event.currentTarget;
                                setNatural({ w: el.naturalWidth, h: el.naturalHeight });
                            }}
                            onError={() => setFailed(true)}
                            className="pointer-events-none absolute max-w-none"
                            style={{
                                left: offset.x,
                                top: offset.y,
                                width: dispW || undefined,
                                height: dispH || undefined
                            }}
                        />
                        {natural.w > 0 && (
                            <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                                <div className="absolute inset-y-0 left-1/3 w-px bg-white/15" />
                                <div className="absolute inset-y-0 left-2/3 w-px bg-white/15" />
                                <div className="absolute inset-x-0 top-1/3 h-px bg-white/15" />
                                <div className="absolute inset-x-0 top-2/3 h-px bg-white/15" />
                            </div>
                        )}
                    </div>
                    <div className="mt-3 flex items-center gap-3">
                        <span className="shrink-0 text-[11px] text-ink-faint">
                            {t('appearance.cropZoom')}
                        </span>
                        <input
                            type="range"
                            min={1}
                            max={4}
                            step={0.01}
                            value={zoom}
                            onChange={(event) => applyZoom(Number(event.target.value))}
                            className="h-1 flex-1 accent-brand"
                            aria-label={t('appearance.cropZoom')}
                        />
                        <button
                            type="button"
                            onClick={() => applyZoom(1)}
                            className="flex shrink-0 items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
                        >
                            <RotateCcw size={11} />
                            {t('appearance.cropReset')}
                        </button>
                    </div>
                    <div className="mt-2 text-[11px] leading-4 text-ink-faint">
                        {t('appearance.cropHint')}
                    </div>
                    {failed && (
                        <div className="mt-1 text-[11px] text-statusWarning">{t('appearance.cropFail')}</div>
                    )}
                </div>
                <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
                    <button type="button" onClick={onCancel} className="ui-btn-ghost px-3 py-1.5">
                        {t('common.cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={confirm}
                        disabled={busy || !natural.w}
                        className="ui-btn-primary px-3 py-1.5 disabled:opacity-60"
                    >
                        {t('appearance.cropApply')}
                    </button>
                </div>
            </div>
        </div>
    );
};

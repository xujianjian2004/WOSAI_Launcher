import React, { useEffect, useId, useState } from 'react';

// Dial colours are theme tokens: services/theme.ts derives `--gauge-*` per
// theme (brand arc on dark, ink→brand on paper, graphite for the achromatic
// theme) and index.css keeps the original warm artwork as the pre-JS fallback.
const GAUGE_FILLED = 'var(--gauge-arc-a)';
const GAUGE_FILLED_END = 'var(--gauge-arc-b)';
const GAUGE_TRACK = 'var(--gauge-track)';
const GAUGE_MINOR = 'var(--gauge-tick)';
const GAUGE_DOT = 'var(--gauge-dot)';
const GAUGE_DOT_GLOW = 'var(--gauge-dot-glow)';
const GAUGE_ARC_GLOW = 'var(--gauge-arc-glow)';

/**
 * Automotive-HUD speedometer gauge: a glowing gradient progress arc (theme
 * brand) riding over a dim track, with a bright endpoint dot sweeping along
 * the arc. The detailed variant (the headline VRAM dial) also draws a
 * minor/major tick ring and quarter scale numbers; the compact variant is
 * arc + dot + readout only.
 *
 * Everything animates with pure CSS: the arc sweeps via stroke-dashoffset and
 * the dot rides a <g> rotated around the centre — both share one easing, so
 * load and every poll update glide in step without timers or rAF loops. While
 * un-armed they sit at zero, so the first paint is a single sweep-in.
 */
export const RadialGauge: React.FC<{
    percent: number | null;
    caption: string;
    value?: string;
    size?: number;
    detailed?: boolean;
}> = ({ percent, caption, value, size = 116, detailed = false }) => {
    const known = typeof percent === 'number' && Number.isFinite(percent);
    const safe = known ? Math.min(Math.max(percent as number, 0), 100) : 0;
    const [armed, setArmed] = useState(false);
    useEffect(() => {
        const id = requestAnimationFrame(() => setArmed(true));
        return () => cancelAnimationFrame(id);
    }, []);
    const shown = known && armed ? safe : 0;
    const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
    const gradientId = `gauge-arc-${uid}`;
    const arcGlowId = `gauge-arc-glow-${uid}`;
    const dotGlowId = `gauge-dot-glow-${uid}`;
    const start = -120; // degrees clockwise from the top, opening downward
    const sweep = 240;
    const cx = size / 2;
    const cy = size / 2;
    const rArc = size / 2 - (detailed ? 10 : 8);
    const arcWidth = detailed ? 6 : 5;
    // Explicit blur radii: CSS drop-shadow was clipped by the SVG filter
    // region (10% of the bbox) whenever the arc was short or the dot rode
    // near the edge, leaving a hard rim around the glow.
    const arcBlur = detailed ? 2.2 : 1.8;
    const dotBlur = detailed ? 2.6 : 2.2;
    const polar = (r: number, deg: number): [number, number] => {
        const rad = (deg * Math.PI) / 180;
        return [cx + r * Math.sin(rad), cy - r * Math.cos(rad)];
    };
    const [ax, ay] = polar(rArc, start);
    const [bx, by] = polar(rArc, start + sweep);
    const arcD = `M ${ax} ${ay} A ${rArc} ${rArc} 0 1 1 ${bx} ${by}`;
    const arcLen = (sweep / 360) * 2 * Math.PI * rArc;
    const needleAngle = start + (shown / 100) * sweep;
    const ease = '700ms cubic-bezier(0.22, 1, 0.36, 1)';
    const minors = detailed ? [5, 10, 15, 20, 30, 35, 40, 45, 55, 60, 65, 70, 80, 85, 90, 95] : [];
    // Every dial carries the 0/25/50/75/100 major ring; only the headline one
    // adds minors and the scale numbers.
    const majors = [0, 25, 50, 75, 100];

    return (
        <div className="relative shrink-0" style={{ width: size, height: size }}>
            <svg
                width={size}
                height={size}
                viewBox={`0 0 ${size} ${size}`}
                aria-hidden="true"
                className="block overflow-visible"
            >
                <defs>
                    <linearGradient
                        id={gradientId}
                        gradientUnits="userSpaceOnUse"
                        x1={cx - rArc}
                        y1={cy}
                        x2={cx + rArc}
                        y2={cy}
                    >
                        <stop offset="0" style={{ stopColor: GAUGE_FILLED }} />
                        <stop offset="1" style={{ stopColor: GAUGE_FILLED_END }} />
                    </linearGradient>
                    {/* userSpaceOnUse with a padded region: gaussian tails are
                        never cut off, so the glow fades to nothing instead of
                        showing a rim. Blur is taken from the alpha, tinted with
                        the dedicated glow token, then merged under the crisp
                        source stroke. */}
                    <filter
                        id={arcGlowId}
                        filterUnits="userSpaceOnUse"
                        x={-16}
                        y={-16}
                        width={size + 32}
                        height={size + 32}
                        colorInterpolationFilters="sRGB"
                    >
                        <feGaussianBlur in="SourceAlpha" stdDeviation={arcBlur} result="arcBlur" />
                        <feFlood style={{ floodColor: GAUGE_ARC_GLOW }} result="arcTint" />
                        <feComposite in="arcTint" in2="arcBlur" operator="in" result="arcGlow" />
                        <feMerge>
                            <feMergeNode in="arcGlow" />
                            <feMergeNode in="SourceGraphic" />
                        </feMerge>
                    </filter>
                    <filter
                        id={dotGlowId}
                        x="-300%"
                        y="-300%"
                        width="700%"
                        height="700%"
                        colorInterpolationFilters="sRGB"
                    >
                        <feGaussianBlur in="SourceAlpha" stdDeviation={dotBlur} result="dotBlur" />
                        <feFlood style={{ floodColor: GAUGE_DOT_GLOW }} result="dotTint" />
                        <feComposite in="dotTint" in2="dotBlur" operator="in" result="dotGlow" />
                        <feMerge>
                            <feMergeNode in="dotGlow" />
                            <feMergeNode in="SourceGraphic" />
                        </feMerge>
                    </filter>
                </defs>
                {minors.map((p) => {
                    const deg = start + (p / 100) * sweep;
                    const [x1, y1] = polar(rArc - 9, deg);
                    const [x2, y2] = polar(rArc - 3.5, deg);
                    return (
                        <line
                            key={p}
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            style={{ stroke: GAUGE_MINOR }}
                            strokeWidth={1.2}
                        />
                    );
                })}
                {majors.map((p) => {
                    const deg = start + (p / 100) * sweep;
                    // Three-step hierarchy: 0/100 are the long bright posts,
                    // 50 is the warm accent at mid-scale, 25/75 stay quiet.
                    const extreme = p === 0 || p === 100;
                    const mid = p === 50;
                    const inner = polar(
                        rArc - (extreme || mid ? (detailed ? 12 : 9) : detailed ? 9 : 7),
                        deg
                    );
                    const [x1, y1] = inner;
                    const [x2, y2] = polar(rArc - 3.5, deg);
                    // 0/100 sit outside the arc ends; the rest nest inside the ring
                    const [lx, ly] = p === 0 || p === 100 ? polar(rArc + 9.5, deg) : polar(rArc - 20, deg);
                    return (
                        <g key={p}>
                            <line
                                x1={x1}
                                y1={y1}
                                x2={x2}
                                y2={y2}
                                className={mid ? undefined : 'text-ink-bright'}
                                style={{ stroke: mid ? GAUGE_FILLED_END : 'currentColor' }}
                                opacity={extreme ? 0.95 : mid ? 0.9 : 0.55}
                                strokeWidth={extreme ? 2.4 : mid ? 2.2 : 1.5}
                                strokeLinecap="round"
                            />
                            {detailed && (
                                <text
                                    x={lx}
                                    y={ly}
                                    className={mid ? 'text-ink-muted' : 'text-ink-faint'}
                                    fill="currentColor"
                                    textAnchor="middle"
                                    dominantBaseline="central"
                                    fontSize={size * 0.066}
                                    fontWeight={extreme || mid ? 700 : 600}
                                >
                                    {p}
                                </text>
                            )}
                        </g>
                    );
                })}
                <path
                    d={arcD}
                    fill="none"
                    style={{ stroke: GAUGE_TRACK }}
                    strokeWidth={arcWidth}
                    strokeLinecap="round"
                />
                {/* Butt cap on the progress arc: the round cap belongs to the
                    moving dot only. A round cap at the fixed start rendered a
                    second bright bead at the track origin. */}
                <path
                    d={arcD}
                    fill="none"
                    stroke={`url(#${gradientId})`}
                    strokeWidth={arcWidth}
                    strokeLinecap="butt"
                    strokeDasharray={arcLen}
                    strokeDashoffset={arcLen * (1 - shown / 100)}
                    filter={`url(#${arcGlowId})`}
                    style={{
                        transition: armed ? `stroke-dashoffset ${ease}` : 'none'
                    }}
                />
                <g
                    data-gauge-needle="true"
                    style={{
                        transform: `rotate(${needleAngle}deg)`,
                        transformOrigin: `${cx}px ${cy}px`,
                        transition: armed ? `transform ${ease}` : 'none'
                    }}
                >
                    <circle
                        cx={cx}
                        cy={cy - rArc}
                        r={detailed ? 4.6 : 4}
                        filter={`url(#${dotGlowId})`}
                        style={{ fill: GAUGE_DOT }}
                    />
                    <circle cx={cx} cy={cy - rArc} r={detailed ? 1.8 : 1.5} fill="#F8FEFF" />
                </g>
            </svg>
            <div
                className="pointer-events-none absolute inset-x-0 flex flex-col items-center"
                style={{ top: detailed ? '34%' : '31%' }}
            >
                <span className="inline-block rounded-md border border-line/70 bg-surface-page/40 px-1 py-[3px] text-[11px] leading-none text-ink-muted">
                    {caption}
                </span>
                <div className="mt-1.5 flex items-baseline gap-0.5">
                    <span
                        className={`${detailed ? 'text-2xl' : 'text-xl'} font-bold leading-none text-ink-bright tabular-nums`}
                    >
                        {value ?? (known ? safe.toFixed(1) : '—')}
                    </span>
                    {value === undefined && known && (
                        <span className="text-[11px] font-semibold leading-none text-ink-muted">%</span>
                    )}
                </div>
            </div>
        </div>
    );
};

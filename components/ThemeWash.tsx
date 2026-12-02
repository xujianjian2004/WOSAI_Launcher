import React from 'react';
import { themeById } from '../services/theme';
import { useTheme } from '../ThemeContext';

/**
 * A band of light that sweeps across the window while the palette swaps.
 *
 * The tokens change in one frame, so six surfaces would blink at once; the band
 * gives that cut something to happen behind. It is a *highlight*, not a veil:
 * on a dark palette it adds light (screen blend), on a light one it tints with
 * the incoming brand instead of smearing grey over everything.
 */
export const ThemeWash: React.FC = () => {
    const { wash } = useTheme();
    if (!wash) return null;

    const from = themeById(wash.from).anchors;
    const to = themeById(wash.to).anchors;
    const incomingDark = themeById(wash.to).base === 'dark';

    // Alpha lives on the stops, not on the layer, so both ends of the band stay
    // soft. The middle is the highlight; the shoulders are the two palettes.
    const gradient = incomingDark
        ? `linear-gradient(95deg, transparent 0%, ${from.brand}2e 30%, rgba(255,255,255,0.46) 50%, ${to.brand}40 70%, transparent 100%)`
        : `linear-gradient(95deg, transparent 0%, ${from.brand}26 30%, ${to.brand}40 52%, rgba(0,0,0,0.12) 72%, transparent 100%)`;

    return (
        <div aria-hidden="true" className="theme-wash">
            <div
                key={wash.key}
                className={`theme-wash__band ${wash.direction === 1 ? 'is-forward' : 'is-backward'} ${incomingDark ? 'is-light' : 'is-tint'}`}
                style={{ backgroundImage: gradient }}
            />
        </div>
    );
};
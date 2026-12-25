import React, { useLayoutEffect, useRef, useState } from 'react';
import {
    Play,
    Terminal,
    Layers,
    Boxes,
    Workflow,
    Wrench,
    Settings as SettingsIcon,
    Palette,
    HelpCircle
} from 'lucide-react';
import { useTranslation } from '../i18n';
import type { TabView } from '../types';
import { NavItem } from './AppChrome';

interface NavEntry {
    id: TabView;
    icon: React.ReactNode;
    labelKey: string;
}

const PRIMARY_NAV: NavEntry[] = [
    { id: 'dashboard', icon: <Play size={20} />, labelKey: 'sidebar.dashboardShort' },
    { id: 'console', icon: <Terminal size={20} />, labelKey: 'sidebar.console' },
    { id: 'versions', icon: <Layers size={20} />, labelKey: 'sidebar.versionsShort' },
    { id: 'resources', icon: <Boxes size={20} />, labelKey: 'sidebar.resources' },
    { id: 'workflows', icon: <Workflow size={20} />, labelKey: 'sidebar.workflows' },
    { id: 'maintenance', icon: <Wrench size={20} />, labelKey: 'sidebar.maintenance' },
    { id: 'settings', icon: <SettingsIcon size={20} />, labelKey: 'sidebar.settingsShort' }
];

// Appearance and About sit with the chrome-level controls rather than in the
// page list: they change how every page looks / where to read about the app.
const FOOTER_NAV: NavEntry[] = [
    { id: 'appearance', icon: <Palette size={20} />, labelKey: 'sidebar.appearance' },
    { id: 'about', icon: <HelpCircle size={20} />, labelKey: 'sidebar.about' }
];

/**
 * Compact sidebar rail with two sliding layers: a pill that glides to the
 * active item, and a fainter one that follows the cursor (the "pushed over"
 * flow). Positions are measured from the buttons via getBoundingClientRect so
 * it stays correct even though the bottom group is separated by a flex spacer.
 */
export const AppSidebar: React.FC<{
    currentTab: TabView;
    onSelect: (tab: TabView) => void;
    chromeTokens: React.CSSProperties;
}> = ({ currentTab, onSelect, chromeTokens }) => {
    const { t } = useTranslation();
    const railRef = useRef<HTMLDivElement>(null);
    const navItemRefs = useRef(new Map<string, HTMLButtonElement>());
    const [navActiveTop, setNavActiveTop] = useState<number | null>(null);
    // 悬停层：位置(navHoverTop)与可见(navHoverOn)分开——移出侧栏时只在原位淡出，
    // 不滑回选中位（否则淡出途中会「扫回」当前页那一格，像回弹，反而更卡）。
    const [navHoverTop, setNavHoverTop] = useState(0);
    const [navHoverOn, setNavHoverOn] = useState(false);

    const registerNavItem = (id: string) => (el: HTMLButtonElement | null) => {
        if (el) navItemRefs.current.set(id, el);
        else navItemRefs.current.delete(id);
    };

    const measureNavTop = (id: string) => {
        const rail = railRef.current;
        const el = navItemRefs.current.get(id);
        if (!rail || !el) return null;
        return el.getBoundingClientRect().top - rail.getBoundingClientRect().top;
    };

    const handleNavHover = (id: string) => {
        const top = measureNavTop(id);
        if (top != null) {
            setNavHoverTop(top);
            setNavHoverOn(true);
        }
    };
    const handleNavLeave = () => setNavHoverOn(false);

    useLayoutEffect(() => {
        const update = () => setNavActiveTop(measureNavTop(currentTab));
        update();
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, [currentTab]);

    const renderItem = (entry: NavEntry) => (
        <NavItem
            key={entry.id}
            icon={entry.icon}
            label={t(entry.labelKey)}
            id={entry.id}
            active={currentTab === entry.id}
            onClick={() => onSelect(entry.id)}
            register={registerNavItem(entry.id)}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
        />
    );

    return (
        <div
            ref={railRef}
            className="mat-chrome mat-rail w-[88px] text-ink flex flex-col items-center pt-2 gap-1 relative"
            style={chromeTokens}
        >
            {/* Hover highlight — follows the cursor between items. */}
            <div
                aria-hidden
                className="pointer-events-none absolute left-1/2 z-0 h-[72px] w-[72px] rounded-lg transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{
                    transform: `translate(-50%, ${navHoverTop}px)`,
                    opacity: navHoverOn ? 1 : 0,
                    backgroundColor: 'var(--wash)'
                }}
            />
            {/* Active pill — glides to the selected item. */}
            <div
                aria-hidden
                className="pointer-events-none absolute left-1/2 z-0 h-[72px] w-[72px] rounded-lg transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{
                    transform: `translate(-50%, ${navActiveTop ?? 0}px)`,
                    opacity: navActiveTop != null ? 1 : 0,
                    backgroundColor: 'var(--nav-active-bg)'
                }}
            />
            {/* Navigation Items */}
            {PRIMARY_NAV.map(renderItem)}

            {/* Spacer */}
            <div className="flex-1" />

            {FOOTER_NAV.map(renderItem)}
            <div className="h-2" />
        </div>
    );
};

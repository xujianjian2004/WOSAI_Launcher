import type { VersionInfo } from '../types.ts';

const CACHE_KEY_PREFIX = 'comfyui_versions_';

interface CacheData {
    stable: VersionInfo[];
    dev: VersionInfo[];
    timestamp: number;
}

export function safeKey(value: string): string {
    return value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}

export function getAllCache(sourceKey: string): CacheData | null {
    try {
        const prefix = `${CACHE_KEY_PREFIX}${sourceKey}_`;
        const stable = localStorage.getItem(prefix + 'stable');
        const dev = localStorage.getItem(prefix + 'dev');
        const timestamp = localStorage.getItem(prefix + 'timestamp');
        if (stable && dev && timestamp) {
            const parsedStable = JSON.parse(stable);
            const parsedDev = JSON.parse(dev);
            // Only trust entries that are still arrays of objects with an id; a
            // hand-edited/corrupt localStorage value must not crash the table.
            const ok = (a: unknown): a is VersionInfo[] =>
                Array.isArray(a) &&
                a.every((x) => x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string');
            if (ok(parsedStable) && ok(parsedDev)) {
                return { stable: parsedStable, dev: parsedDev, timestamp: parseInt(timestamp) };
            }
        }
    } catch (error) {
        console.error('[Cache] Read error:', error);
    }
    return null;
}

export function setAllCache(sourceKey: string, stable: VersionInfo[], dev: VersionInfo[]): void {
    try {
        const prefix = `${CACHE_KEY_PREFIX}${sourceKey}_`;
        localStorage.setItem(prefix + 'stable', JSON.stringify(stable));
        localStorage.setItem(prefix + 'dev', JSON.stringify(dev));
        localStorage.setItem(prefix + 'timestamp', Date.now().toString());
    } catch (error) {
        console.error('[Cache] Write error:', error);
    }
}

export function clearAllCache(sourceKey: string): void {
    try {
        const prefix = `${CACHE_KEY_PREFIX}${sourceKey}_`;
        localStorage.removeItem(prefix + 'stable');
        localStorage.removeItem(prefix + 'dev');
        localStorage.removeItem(prefix + 'timestamp');
    } catch (error) {
        console.error('[Cache] Clear error:', error);
    }
}

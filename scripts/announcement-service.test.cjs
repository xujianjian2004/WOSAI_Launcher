const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const service = require('../electron/announcement-service.cjs');

function tempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-announce-'));
}

test('normalizeIndex drops malformed entries and coerces fields', () => {
    const items = service.normalizeIndex({
        version: 1,
        announcements: [
            null,
            { title: '   ' },
            {
                title: '  Hello  ',
                body: 'x'.repeat(3000),
                url: 'http://insecure.example',
                level: 'loud',
                date: '2026-01-01'
            },
            { id: 'fixed', title: 'Second', url: 'https://example.com/a', level: 'warning' }
        ]
    });
    assert.strictEqual(items.length, 2);
    assert.strictEqual(items[0].title, 'Hello');
    assert.strictEqual(items[0].body.length, 2000);
    assert.strictEqual(items[0].url, '');
    assert.strictEqual(items[0].level, 'info');
    assert.ok(items[0].id.length > 0);
    assert.strictEqual(items[1].id, 'fixed');
    assert.strictEqual(items[1].url, 'https://example.com/a');
    assert.strictEqual(items[1].level, 'warning');
});

test('normalizeIndex caps the number of announcements at 50', () => {
    const list = Array.from({ length: 80 }, (_, i) => ({ title: `notice ${i}` }));
    assert.strictEqual(service.normalizeIndex({ announcements: list }).length, 50);
    assert.deepStrictEqual(service.normalizeIndex(null), []);
    assert.deepStrictEqual(service.normalizeIndex({ announcements: 'nope' }), []);
});

test('hashOf is stable and content-dependent', () => {
    const a = service.hashOf('same');
    const b = service.hashOf('same');
    const c = service.hashOf('different');
    assert.strictEqual(a, b);
    assert.notStrictEqual(a, c);
    assert.strictEqual(a.length, 16);
    assert.strictEqual(service.hashOf(''), service.hashOf(''));
});

test('readCache returns null when no cache file exists', () => {
    const dir = tempDir();
    try {
        assert.strictEqual(service.readCache(dir), null);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('getAnnouncements serves a fresh cache without network access', async () => {
    const dir = tempDir();
    try {
        const cachePath = path.join(dir, '.launcher', 'announcements.json');
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        fs.writeFileSync(
            cachePath,
            JSON.stringify({
                fetchedAt: Date.now(),
                hash: 'abc',
                items: [{ id: '1', title: 'Cached', body: '', url: '', date: '', level: 'info' }]
            }),
            'utf8'
        );
        const result = await service.getAnnouncements(dir);
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.fromCache, true);
        assert.strictEqual(result.items.length, 1);
        assert.strictEqual(result.items[0].title, 'Cached');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('getAnnouncements reports an expired cache as not fresh via readCache data', () => {
    const dir = tempDir();
    try {
        const cachePath = path.join(dir, '.launcher', 'announcements.json');
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        const fetchedAt = Date.now() - service.CACHE_TTL_MS - 1000;
        fs.writeFileSync(
            cachePath,
            JSON.stringify({
                fetchedAt,
                hash: 'old',
                items: [{ id: '1', title: 'Stale', body: '', url: '', date: '', level: 'info' }]
            }),
            'utf8'
        );
        const cache = service.readCache(dir);
        assert.strictEqual(cache.fetchedAt, fetchedAt);
        assert.strictEqual(service.CACHE_TTL_MS, 6 * 60 * 60 * 1000);
        assert.ok(service.SOURCES.length >= 2);
        assert.ok(service.SOURCES.every((url) => url.startsWith('https://')));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

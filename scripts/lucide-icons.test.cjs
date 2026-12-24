'use strict';

// lucide-react 1.x removed every brand icon, so a naive major bump silently
// drops icons at build time (the import resolves to undefined and the page
// renders nothing in that slot). This test keeps the icon list honest.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');

function sourceFiles(dir, found = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (
            entry.name === 'node_modules' ||
            entry.name === 'dist' ||
            entry.name === '.git' ||
            entry.name === '.cache' ||
            entry.name === 'launcher-data'
        )
            continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) sourceFiles(full, found);
        else if (/\.tsx?$/.test(entry.name)) found.push(full);
    }
    return found;
}

function lucideExports() {
    const pkg = JSON.parse(
        fs.readFileSync(path.join(root, 'node_modules', 'lucide-react', 'package.json'), 'utf8')
    );
    const candidates = [
        path.join(root, 'node_modules', 'lucide-react', pkg.main || 'dist/cjs/lucide-react.js'),
        path.join(root, 'node_modules', 'lucide-react', 'dist', 'umd', 'lucide-react.js'),
        path.join(root, 'node_modules', 'lucide-react', 'dist', 'esm', 'lucide-react.js')
    ];
    const file = candidates.find((candidate) => fs.existsSync(candidate));
    assert.ok(file, 'lucide-react dist not found');
    const source = fs.readFileSync(file, 'utf8');
    const names = new Set();
    for (const match of source.matchAll(/exports\.([A-Za-z0-9_$]+)\s*=/g)) names.add(match[1]);
    for (const match of source.matchAll(/([A-Za-z0-9_$]+):\s*LucideIcon/g)) names.add(match[1]);
    return { names, version: pkg.version };
}

test('every lucide icon the launcher imports still exists', () => {
    const { names, version } = lucideExports();
    const used = new Map();
    for (const file of sourceFiles(root)) {
        const source = fs.readFileSync(file, 'utf8');
        for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'lucide-react'/g)) {
            for (const raw of match[1].split(',')) {
                const name = raw.trim().split(/\s+as\s+/)[0];
                if (name) used.set(name, path.relative(root, file));
            }
        }
    }

    assert.ok(used.size >= 40, `expected the app to use a real icon set, found ${used.size}`);
    const missing = [...used].filter(([name]) => !names.has(name));
    assert.deepEqual(
        missing.map(([name, file]) => `${name} (${file})`),
        [],
        `lucide-react ${version} no longer exports these icons`
    );
});

test('brand marks the launcher needs are vendored, not imported from lucide', () => {
    // Github was dropped in lucide 1.x; the launcher keeps its own copy.
    const mark = path.join(root, 'components', 'icons', 'GithubMark.tsx');
    assert.ok(fs.existsSync(mark), 'components/icons/GithubMark.tsx is missing');
    const about = fs.readFileSync(path.join(root, 'components', 'About.tsx'), 'utf8');
    assert.ok(/GithubMark/.test(about), 'About should use the local GitHub mark');
    assert.ok(
        !/import\s*\{[^}]*\bGithub\b[^}]*\}\s*from\s*'lucide-react'/.test(about),
        'About must not import the removed Github icon from lucide-react'
    );
});

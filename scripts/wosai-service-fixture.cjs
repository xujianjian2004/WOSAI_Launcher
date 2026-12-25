'use strict';

const { after } = require('node:test');
const fs = require('fs/promises');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { createWosaiService, pathsFor } = require('../electron/wosai-service.cjs');
const { readJson, download } = require('../electron/wosai-download.cjs');

// Drop the shared parent once this file's tests finish so `.cache` returns to
// empty after a run; rmdir only succeeds when every fixture cleaned up.
after(() => fs.rmdir(path.resolve('.cache', 'wosai-tests')).catch(() => {}));

const A = 'a'.repeat(40),
    B = 'b'.repeat(40);
const required = {
    '__init__.py': '# fixture\n',
    'pyproject.toml': '[project]\nname = "WOSAI-ComfyUI"\nversion = "2.1.10"\n',
    'requirements.txt': 'rfc8785==0.1.4\njsonschema>=4.20,<5\n',
    'extension.json': '{}\n',
    'nodes/__init__.py': '# node registry\n',
    'web/hub-bar.js': '// frontend\n'
};

// Small stored-ZIP fixture writer; archive validation uses the real ZIP reader.
function zipEntries(entries) {
    let offset = 0;
    const bodies = [],
        central = [];
    for (const entry of entries) {
        const name = Buffer.from(entry.name, 'utf8'),
            data = Buffer.from(entry.data || '', 'utf8');
        let crc = 0xffffffff;
        for (const byte of data) {
            crc ^= byte;
            for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
        crc = (crc ^ 0xffffffff) >>> 0;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x800, 6);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        bodies.push(local, name, data);
        const header = Buffer.alloc(46);
        header.writeUInt32LE(0x02014b50);
        header.writeUInt16LE(0x0314, 4);
        header.writeUInt16LE(20, 6);
        header.writeUInt16LE(0x800, 8);
        header.writeUInt32LE(crc, 16);
        header.writeUInt32LE(data.length, 20);
        header.writeUInt32LE(data.length, 24);
        header.writeUInt16LE(name.length, 28);
        header.writeUInt32LE(((entry.mode || 0x81a4) << 16) >>> 0, 38);
        header.writeUInt32LE(offset, 42);
        central.push(header, name);
        offset += local.length + name.length + data.length;
    }
    const directory = Buffer.concat(central),
        end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...bodies, directory, end]);
}

function archive(sha, extra = {}) {
    return zipEntries(
        Object.entries({ ...required, ...extra }).map(([name, data]) => ({
            name: `WOSAI-ComfyUI-${sha}/${name}`,
            data
        }))
    );
}

async function fixture(t, overrides = {}) {
    const root = path.resolve(
        '.cache',
        'wosai-tests',
        `${Date.now()}-${crypto.randomUUID()}`,
        '便携包 space [1]'
    );
    await fs.mkdir(path.join(root, 'ComfyUI', 'custom_nodes'), { recursive: true });
    await fs.mkdir(path.join(root, 'ComfyUI', 'comfy_api', 'latest'), { recursive: true });
    await fs.writeFile(path.join(root, 'ComfyUI', 'main.py'), '# fixture\n', 'utf8');
    await fs.writeFile(
        path.join(root, 'ComfyUI', 'comfy_api', 'latest', '__init__.py'),
        '# fixture\n',
        'utf8'
    );
    await fs.mkdir(path.join(root, 'python_embeded'));
    await fs.writeFile(path.join(root, 'python_embeded', 'python.exe'), '', 'utf8');
    const state = {
        sha: A,
        archives: { [A]: archive(A), [B]: archive(B, { 'web/hub-bar.js': '// changed\n' }) },
        requests: [],
        calls: [],
        running: false,
        stages: [],
        settings: {}
    };
    const server = http.createServer((req, res) => {
        state.requests.push(req.url);
        if (req.url === '/metadata') {
            res.end(JSON.stringify({ sha: state.sha }));
            return;
        }
        if (req.url === '/redirect') {
            res.writeHead(302, { Location: `/zip/${state.sha}` });
            res.end();
            return;
        }
        if (req.url === '/bad-redirect') {
            res.writeHead(302, { Location: 'http://[' });
            res.end();
            return;
        }
        if (req.url === '/limited') {
            res.writeHead(403, { 'x-ratelimit-remaining': '0' });
            res.end('{}');
            return;
        }
        if (req.url === '/timeout') return;
        if (req.url === '/interrupted') {
            res.writeHead(200, { 'Content-Length': 2000 });
            res.write('PK');
            setTimeout(() => res.destroy(), 10);
            return;
        }
        if (req.url.startsWith('/zip/')) {
            const buffer = state.archives[req.url.slice(5)];
            res.writeHead(200, { 'Content-Length': buffer.length });
            res.end(buffer);
            return;
        }
        res.writeHead(404);
        res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    // Each fixture lives in its own timestamped folder under .cache; remove it so
    // repeated test runs do not pile up hundreds of temporary trees.
    t.after(async () => {
        const dir = path.dirname(root);
        try {
            // Windows briefly keeps extracted files busy after the stream closes, so
            // give rm a few retries instead of swallowing a one-shot failure and
            // leaving the tree behind for the next run to trip over.
            await fs.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
        } catch (error) {
            console.warn(`[wosai-test] temp cleanup failed for ${dir}:`, error);
        }
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const options = {
        getRoot: () => root,
        getSettings: () => state.settings,
        isComfyRunning: () => state.running,
        externalComfyRunning: async () => false,
        onProgress: (progress) => state.stages.push(progress.stage),
        runProcess: async (exe, args, config) => {
            state.calls.push({ exe, args, config });
            return '{}';
        },
        network: {
            readJson: () => readJson(`${base}/metadata`, { allowHttp: true }),
            download: (url, destination, callback) => {
                state.lastDownloadUrl = url;
                return download(`${base}/zip/${state.sha}`, destination, callback, { allowHttp: true });
            }
        },
        ...overrides
    };
    const service = createWosaiService(options);
    return {
        root,
        state,
        options,
        service,
        base,
        target: path.join(root, 'ComfyUI', 'custom_nodes', 'WOSAI-ComfyUI')
    };
}

module.exports = { zipEntries, archive, fixture, A, B, required, createWosaiService, pathsFor };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('module');

test('package-apply claims its single-flight lock before awaiting package collection', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-pkg-race-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) } };
    const pendingCollects = [];
    const fakeManifest = {
        STATUS: { toApply: 'to_apply', manualRequired: 'manual_required', notApplicable: 'not_applicable' },
        ManifestError: class ManifestError extends Error {},
        parseManifest: (json) => json,
        verifyIntegrity: () => ({ ok: true, declared: 'abc' }),
        diffManifest: () => ({
            results: [
                {
                    kind: 'dependency',
                    status: 'to_apply',
                    id: 'dep-1',
                    title: 'requests',
                    raw: { packages: [{ spec: 'requests' }] }
                }
            ],
            summary: {}
        })
    };
    const fakeEnvService = {
        collectPackages: () => {
            let resolve;
            const promise = new Promise((r) => {
                resolve = r;
            });
            pendingCollects.push({ promise, resolve });
            return promise;
        },
        pipArgs: () => ['-m', 'pip', 'install'],
        runStreaming: async () => ({ code: 0, output: '' })
    };

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        if (request.endsWith('package-manifest.cjs')) return fakeManifest;
        if (request.endsWith('env-service.cjs')) return fakeEnvService;
        return originalLoad.call(this, request, parent, isMain);
    };
    const file = path.resolve(__dirname, '../electron/ipc/package.cjs');
    delete require.cache[file];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[file];
    });

    require(file)({
        sendLog: () => {},
        getSettings: () => ({ usePypiMirror: false, pypiMirrorUrl: '' }),
        getComfyDir: () => path.join(dir, 'root'),
        getMainWindow: () => null,
        resolvePythonForSettings: () => ({
            pythonExe: 'python.exe',
            pythonReady: true,
            info: { git: { executable: 'git.exe' } }
        }),
        isComfyRunning: () => false
    });
    const apply = handlers.get('package-apply');
    const payload = JSON.stringify({ name: 'pack', version: 1 });

    // First apply starts and blocks on collectPackages (the await used to sit before
    // the lock was claimed).
    const first = apply({}, payload);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pendingCollects.length, 1, 'first apply awaiting collectPackages');

    // A concurrent apply must be rejected immediately instead of racing the first.
    const second = await Promise.race([
        apply({}, payload),
        new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 800))
    ]);
    assert.deepEqual(second, { ok: false, code: 'BUSY', message: '已有任务在执行' });
    assert.equal(pendingCollects.length, 1, 'second apply must not reach collectPackages');

    // Finish the first run and verify the lock is released afterward.
    pendingCollects[0].resolve({ ok: true, packages: [] });
    const firstResult = await first;
    assert.equal(firstResult.ok, true);
    assert.equal(firstResult.succeeded, 1);

    const third = apply({}, payload);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pendingCollects.length, 2, 'lock released after first apply settled');
    pendingCollects[1].resolve({ ok: true, packages: [] });
    assert.equal((await third).ok, true);
});

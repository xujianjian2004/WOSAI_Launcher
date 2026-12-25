const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const quick = require('../electron/quick-directories.cjs');

const cacheDir = path.resolve(__dirname, '..', '.cache');
const tempDirs = [];

function tmp(prefix) {
    fs.mkdirSync(cacheDir, { recursive: true });
    const dir = fs.mkdtempSync(path.join(cacheDir, `${prefix}-`));
    tempDirs.push(dir);
    return dir;
}

function write(file, content = 'x') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
}

test.after(() => {
    for (const dir of tempDirs.splice(0)) {
        try {
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
        } catch (error) {
            console.warn(`[quick-directories.test] cleanup failed: ${dir}: ${error.message}`);
        }
    }
    try {
        fs.rmdirSync(cacheDir);
    } catch (_error) {
        /* other suites may still use it */
    }
});

function makeFixture() {
    const base = tmp('quick-desktop');
    const comfyRoot = path.join(base, 'ComfyUI-Installs', 'ComfyUI');
    const source = path.join(comfyRoot, 'ComfyUI');
    const shared = path.join(base, 'ComfyUI-Shared');
    const appData = path.join(tmp('quick-appdata'), 'Roaming');
    fs.mkdirSync(path.join(source, 'custom_nodes'), { recursive: true });
    fs.mkdirSync(path.join(source, 'user', 'default', 'workflows'), { recursive: true });
    fs.mkdirSync(path.join(source, 'input', '3d'), { recursive: true });
    write(path.join(source, 'input', 'example.png'));
    fs.mkdirSync(path.join(source, 'output'), { recursive: true });
    write(path.join(source, 'output', '_output_images_will_be_put_here'), '');
    write(path.join(source, 'models', 'checkpoints', 'desktop.ini'), '');
    write(path.join(source, 'models', 'checkpoints', 'put_checkpoints_here'), '');
    write(path.join(shared, 'input', '4K.jpg'), 'real input');
    write(path.join(shared, 'output', 'ComfyUI_00001_.png'), 'real output');
    fs.mkdirSync(path.join(shared, 'models', 'checkpoints'), { recursive: true });
    return { base, comfyRoot, source, shared, appData };
}

function writeDesktopSettings(appData, settings) {
    const dir = path.join(appData, 'Comfy Desktop');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings), 'utf8');
    return dir;
}

test('Desktop settings point input/output to ComfyUI-Shared while models prefer real content', () => {
    const fx = makeFixture();
    writeDesktopSettings(fx.appData, {
        inputDir: path.join(fx.shared, 'input'),
        outputDir: path.join(fx.shared, 'output'),
        modelsDirs: [path.join(fx.shared, 'models')]
    });
    write(path.join(fx.source, 'models', 'checkpoints', 'model.safetensors'), 'weights');

    const byKey = Object.fromEntries(
        quick
            .resolveQuickDirectories({ comfyRoot: fx.comfyRoot, appDataDir: fx.appData })
            .map((entry) => [entry.key, entry])
    );

    assert.deepStrictEqual(Object.keys(byKey), quick.QUICK_KEYS);
    assert.strictEqual(byKey.rootDir.path, path.resolve(fx.comfyRoot));
    assert.strictEqual(byKey.customNodes.path, path.join(fx.source, 'custom_nodes'));
    assert.strictEqual(byKey.workflowDir.path, path.join(fx.source, 'user', 'default', 'workflows'));

    assert.strictEqual(byKey.inputDir.path, path.join(fx.shared, 'input'));
    assert.strictEqual(byKey.inputDir.source, 'desktop-settings');
    assert.strictEqual(byKey.inputDir.hint, 'ComfyUI-Shared\\input');
    assert.strictEqual(byKey.inputDir.exists, true);

    assert.strictEqual(byKey.outputDir.path, path.join(fx.shared, 'output'));
    assert.strictEqual(byKey.outputDir.source, 'desktop-settings');
    assert.strictEqual(byKey.outputDir.hint, 'ComfyUI-Shared\\output');

    // Shared/models is only an empty skeleton; the populated local models dir wins.
    assert.strictEqual(byKey.modelsDir.path, path.join(fx.source, 'models'));
    assert.strictEqual(byKey.modelsDir.source, 'local');
    assert.strictEqual(byKey.modelsDir.hint, 'models');
});

test('scans sibling ComfyUI-Shared without Desktop settings', () => {
    const fx = makeFixture();
    write(path.join(fx.shared, 'models', 'checkpoints', 'shared-model.safetensors'), 'weights');

    const byKey = Object.fromEntries(
        quick
            .resolveQuickDirectories({ comfyRoot: fx.comfyRoot, appDataDir: fx.appData })
            .map((entry) => [entry.key, entry])
    );
    assert.strictEqual(byKey.inputDir.path, path.join(fx.shared, 'input'));
    assert.strictEqual(byKey.inputDir.source, 'shared');
    assert.strictEqual(byKey.outputDir.path, path.join(fx.shared, 'output'));
    assert.strictEqual(byKey.outputDir.source, 'shared');
    assert.strictEqual(byKey.modelsDir.path, path.join(fx.shared, 'models'));
    assert.strictEqual(byKey.modelsDir.source, 'shared');
});

test('placeholder-only shared dirs yield to populated local dirs, and placeholder-only locals stay local', () => {
    const base = tmp('quick-placeholder');
    const comfyRoot = path.join(base, 'ComfyUI-Installs', 'ComfyUI');
    const source = path.join(comfyRoot, 'ComfyUI');
    const shared = path.join(base, 'ComfyUI-Shared');
    write(path.join(source, 'input', 'real.png'), 'input');
    fs.mkdirSync(path.join(source, 'output'), { recursive: true });
    write(path.join(source, 'output', '_output_images_will_be_put_here'), '');
    write(path.join(shared, 'input', 'example.png'));
    fs.mkdirSync(path.join(shared, 'output'), { recursive: true });

    const byKey = Object.fromEntries(
        quick
            .resolveQuickDirectories({ comfyRoot, appDataDir: path.join(base, 'no-appdata') })
            .map((entry) => [entry.key, entry])
    );
    assert.strictEqual(byKey.inputDir.path, path.join(source, 'input'));
    assert.strictEqual(byKey.inputDir.source, 'local');
    assert.strictEqual(byKey.outputDir.path, path.join(shared, 'output'));
    assert.strictEqual(byKey.outputDir.source, 'shared');
});

test('portable installs without ComfyUI-Shared resolve to their local ComfyUI dirs', () => {
    const base = tmp('quick-portable');
    const comfyRoot = path.join(base, 'ComfyUI_windows_portable');
    const source = path.join(comfyRoot, 'ComfyUI');
    fs.mkdirSync(path.join(comfyRoot, 'python_embeded'), { recursive: true });
    fs.mkdirSync(path.join(source, 'input'), { recursive: true });
    fs.mkdirSync(path.join(source, 'output'), { recursive: true });
    fs.mkdirSync(path.join(source, 'models'), { recursive: true });
    fs.mkdirSync(path.join(source, 'custom_nodes'), { recursive: true });
    fs.mkdirSync(path.join(source, 'user', 'default', 'workflows'), { recursive: true });

    const byKey = Object.fromEntries(
        quick
            .resolveQuickDirectories({ comfyRoot, appDataDir: path.join(base, 'no-appdata') })
            .map((entry) => [entry.key, entry])
    );
    for (const key of ['inputDir', 'outputDir', 'modelsDir']) {
        assert.strictEqual(byKey[key].source, 'local');
        assert.strictEqual(byKey[key].exists, true);
        assert.strictEqual(byKey[key].path.startsWith(source), true);
    }
    assert.strictEqual(byKey.inputDir.hint, 'input');
});

test('portable package ignores Desktop global settings and stays inside the install', () => {
    const base = tmp('quick-portable-polluted');
    const comfyRoot = path.join(base, 'ComfyUI_windows_portable');
    const source = path.join(comfyRoot, 'ComfyUI');
    fs.mkdirSync(path.join(comfyRoot, 'python_embeded'), { recursive: true });
    fs.mkdirSync(path.join(source, 'input'), { recursive: true });
    write(path.join(source, 'input', 'mine.png'), 'input');
    fs.mkdirSync(path.join(source, 'output'), { recursive: true });
    write(path.join(source, 'output', 'ComfyUI_00001_.png'), 'output');
    fs.mkdirSync(path.join(source, 'models', 'checkpoints'), { recursive: true });
    write(path.join(source, 'models', 'checkpoints', 'local.safetensors'), 'weights');

    // A Desktop install elsewhere on the machine records global shared dirs in
    // the same APPDATA; a portable quick entry must never follow them.
    const appData = tmp('quick-portable-appdata');
    const otherShared = path.join(base, 'Comfy-Desktop', 'ComfyUI-Shared');
    writeDesktopSettings(appData, {
        inputDir: path.join(otherShared, 'input'),
        outputDir: path.join(otherShared, 'output'),
        modelsDirs: [path.join(otherShared, 'models')]
    });
    write(path.join(otherShared, 'input', 'desktop.png'), 'other input');
    write(path.join(otherShared, 'output', 'desktop.png'), 'other output');
    write(path.join(otherShared, 'models', 'checkpoints', 'other.safetensors'), 'weights');

    assert.strictEqual(quick.usesDesktopSharedDirs(comfyRoot), false);
    const byKey = Object.fromEntries(
        quick.resolveQuickDirectories({ comfyRoot, appDataDir: appData }).map((entry) => [entry.key, entry])
    );
    for (const key of ['inputDir', 'outputDir', 'modelsDir']) {
        assert.strictEqual(byKey[key].source, 'local', key);
        assert.strictEqual(
            byKey[key].path,
            path.join(source, key === 'inputDir' ? 'input' : key === 'outputDir' ? 'output' : 'models')
        );
        assert.strictEqual(byKey[key].exists, true);
    }
});

test('huishi package resolves to its local ComfyUI dirs', () => {
    const base = tmp('quick-huishi');
    const comfyRoot = path.join(base, 'comfyui_huishi');
    const source = path.join(comfyRoot, 'ComfyUI');
    write(path.join(comfyRoot, 'python', 'python.exe'), '');
    fs.mkdirSync(path.join(source, 'input'), { recursive: true });
    write(path.join(source, 'input', 'a.png'), 'input');
    fs.mkdirSync(path.join(source, 'output'), { recursive: true });

    const appData = tmp('quick-huishi-appdata');
    const otherShared = path.join(base, 'ComfyUI-Shared');
    writeDesktopSettings(appData, { inputDir: path.join(otherShared, 'input') });
    write(path.join(otherShared, 'input', 'desktop.png'), 'other input');

    assert.strictEqual(quick.usesDesktopSharedDirs(comfyRoot), false);
    const byKey = Object.fromEntries(
        quick.resolveQuickDirectories({ comfyRoot, appDataDir: appData }).map((entry) => [entry.key, entry])
    );
    assert.strictEqual(byKey.inputDir.source, 'local');
    assert.strictEqual(byKey.inputDir.path, path.join(source, 'input'));
});

test('Desktop layout marker keeps shared resolution', () => {
    const fx = makeFixture();
    fs.mkdirSync(path.join(fx.comfyRoot, 'standalone-env'), { recursive: true });
    writeDesktopSettings(fx.appData, {
        inputDir: path.join(fx.shared, 'input'),
        outputDir: path.join(fx.shared, 'output')
    });
    assert.strictEqual(quick.usesDesktopSharedDirs(fx.comfyRoot), true);
    const byKey = Object.fromEntries(
        quick
            .resolveQuickDirectories({ comfyRoot: fx.comfyRoot, appDataDir: fx.appData })
            .map((e) => [e.key, e])
    );
    assert.strictEqual(byKey.inputDir.source, 'desktop-settings');
    assert.strictEqual(byKey.outputDir.source, 'desktop-settings');
});

test('missing shared and local dirs report exists=false on the local default', () => {
    const base = tmp('quick-missing');
    const comfyRoot = path.join(base, 'ComfyUI-Installs', 'ComfyUI');
    const byKey = Object.fromEntries(
        quick
            .resolveQuickDirectories({ comfyRoot, appDataDir: path.join(base, 'no-appdata') })
            .map((entry) => [entry.key, entry])
    );
    assert.strictEqual(byKey.inputDir.exists, false);
    assert.strictEqual(byKey.inputDir.path, path.join(comfyRoot, 'ComfyUI', 'input'));
    assert.strictEqual(byKey.modelsDir.exists, false);
});

test('readDesktopSettings tolerates missing or corrupt settings', () => {
    const appData = tmp('quick-corrupt');
    const dir = path.join(appData, 'Comfy Desktop');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'settings.json'), '{not json', 'utf8');
    assert.deepStrictEqual(quick.readDesktopSettings({ appDataDir: appData }), {
        inputDir: '',
        outputDir: '',
        modelsDirs: []
    });
    fs.writeFileSync(
        path.join(dir, 'settings.json'),
        JSON.stringify({ inputDir: ' X ', modelsDirs: ['a', '', 3] }),
        'utf8'
    );
    assert.deepStrictEqual(quick.readDesktopSettings({ appDataDir: appData }), {
        inputDir: 'X',
        outputDir: '',
        modelsDirs: ['a']
    });
});

test('findDesktopModelConfig matches the install path and buildSharedLaunchArgs respects overrides', () => {
    const fx = makeFixture();
    const desktopDir = writeDesktopSettings(fx.appData, {
        inputDir: path.join(fx.shared, 'input'),
        outputDir: path.join(fx.shared, 'output'),
        modelsDirs: [path.join(fx.shared, 'models')]
    });
    write(
        path.join(desktopDir, 'installations.json'),
        JSON.stringify([
            { id: 'inst-other', installPath: path.join(fx.base, 'elsewhere') },
            { id: 'inst-match', installPath: fx.comfyRoot }
        ])
    );
    const yaml = path.join(desktopDir, 'instance-model-paths', 'inst-match.yaml');
    write(yaml, 'comfy.desktop_0:\n  base_path: x\n');

    assert.strictEqual(
        quick.findDesktopModelConfig({ comfyRoot: fx.comfyRoot, appDataDir: fx.appData }),
        yaml
    );

    const args = quick.buildSharedLaunchArgs({
        comfyRoot: fx.comfyRoot,
        isDesktopLayout: true,
        existingArgs: [],
        appDataDir: fx.appData
    });
    assert.deepStrictEqual(args, [
        '--input-directory',
        path.join(fx.shared, 'input'),
        '--output-directory',
        path.join(fx.shared, 'output'),
        '--extra-model-paths-config',
        yaml
    ]);

    const partial = quick.buildSharedLaunchArgs({
        comfyRoot: fx.comfyRoot,
        isDesktopLayout: true,
        existingArgs: [
            '--input-directory',
            'D:/custom-in',
            '--output-directory=D:/custom-out',
            '--extra-model-paths-config',
            'D:/custom.yaml'
        ],
        appDataDir: fx.appData
    });
    assert.deepStrictEqual(partial, []);

    assert.deepStrictEqual(
        quick.buildSharedLaunchArgs({
            comfyRoot: fx.comfyRoot,
            isDesktopLayout: false,
            existingArgs: [],
            appDataDir: fx.appData
        }),
        []
    );
});

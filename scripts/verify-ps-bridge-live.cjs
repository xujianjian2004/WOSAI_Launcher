'use strict';

// Opt-in live smoke test. All node, dependency and server state stays in .cache.
// It reads the chosen ComfyUI Git checkout and borrows its Python's existing core dependencies.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const { spawn } = require('child_process');
const extract = require('extract-zip');
const { createPSBridgeService, runProcess } = require('../electron/ps-bridge-service.cjs');
const { download } = require('../electron/ps-bridge-download.cjs');

const PACKAGE_DIR = 'WOSAI-ComfyUI';
const PROBE = path.resolve(__dirname, '..', 'electron', 'ps-bridge-probe.py');

async function main() {
    const sourceCore = process.env.WOSAI_TEST_COMFY_ROOT || process.env.PS_BRIDGE_TEST_COMFY_ROOT;
    const python = process.env.WOSAI_TEST_PYTHON || process.env.PS_BRIDGE_TEST_PYTHON;
    if (!sourceCore || !python)
        throw new Error(
            'Set WOSAI_TEST_COMFY_ROOT and WOSAI_TEST_PYTHON to the existing core checkout and Python executable.'
        );
    const root = path.resolve('.cache', 'wosai-plugin-live', `${Date.now()}-${crypto.randomUUID()}`);
    await fs.mkdir(root, { recursive: true });
    const core = path.join(root, 'ComfyUI');
    const dependencies = path.join(root, 'isolated-dependencies');
    const referenceDependencies = path.join(root, 'reference-dependencies');
    const archive = path.join(root, 'comfy-core.zip');
    console.log(`Isolated test directory: ${root}`);
    const referenceCommit = process.env.WOSAI_TEST_CORE_COMMIT || process.env.PS_BRIDGE_TEST_CORE_COMMIT;
    if (referenceCommit) {
        if (!/^[a-f0-9]{40}$/.test(referenceCommit))
            throw new Error('Expected a full ComfyUI reference commit SHA.');
        const archiveOverride =
            process.env.WOSAI_TEST_CORE_ARCHIVE || process.env.PS_BRIDGE_TEST_CORE_ARCHIVE;
        if (archiveOverride) await fs.copyFile(archiveOverride, archive);
        else await download(`https://github.com/Comfy-Org/ComfyUI/archive/${referenceCommit}.zip`, archive);
        const unpacked = path.join(root, 'reference-core');
        await extract(archive, { dir: unpacked });
        const source = path.join(unpacked, `ComfyUI-${referenceCommit}`);
        if (!source.startsWith(root + path.sep) || !core.startsWith(root + path.sep))
            throw new Error('Invalid test directory');
        await fs.rename(source, core);
        await runProcess(
            python,
            [
                '-s',
                '-m',
                'pip',
                'install',
                '--target',
                referenceDependencies,
                '--no-deps',
                '--no-compile',
                '--disable-pip-version-check',
                'av==17.0.0',
                'comfyui-frontend-package==1.49.6',
                'comfy-kitchen==0.2.31',
                'comfy-aimdo==0.4.15',
                'simpleeval',
                'blake3'
            ],
            { timeoutMs: 600000, onLog: console.log }
        );
    } else {
        await runProcess(
            'git',
            [
                '-c',
                `safe.directory=${sourceCore.replace(/\\/g, '/')}`,
                '-C',
                sourceCore,
                'archive',
                'HEAD',
                '-o',
                archive
            ],
            { timeoutMs: 120000 }
        );
        await extract(archive, { dir: core });
    }
    await fs.mkdir(path.join(core, 'custom_nodes'), { recursive: true });
    const wrapper =
        'import sys,os,runpy; sys.path[:0]=sys.argv.pop(1).split(os.pathsep); sys.argv=sys.argv[1:]; runpy.run_path(sys.argv[0],run_name="__main__")';
    const log = [];
    const service = createPSBridgeService({
        getRoot: () => root,
        getSettings: () => ({ pythonPath: python }),
        isComfyRunning: () => false,
        externalComfyRunning: async () => false,
        log: (message) => {
            log.push(message);
            console.log(message);
        },
        runProcess: (exe, args, options) =>
            args.includes('pip')
                ? runProcess(exe, [...args, '--target', dependencies, '--no-compile'], options)
                : runProcess(
                      exe,
                      [
                          '-s',
                          '-B',
                          '-c',
                          wrapper,
                          [dependencies, referenceDependencies].join(path.delimiter),
                          ...args.slice(2)
                      ],
                      options
                  )
    });
    const result = await service.update();
    await fs.writeFile(path.join(root, 'installer-log.txt'), log.join('\n'), 'utf8');
    if (!result.success) throw new Error(JSON.stringify(result));

    const installed = path.join(core, 'custom_nodes', PACKAGE_DIR);
    for (const relative of [
        '__init__.py',
        'pyproject.toml',
        'extension.json',
        path.join('nodes', '__init__.py'),
        path.join('web', 'hub-bar.js')
    ]) {
        const target = path.join(installed, relative);
        const stat = await fs.stat(target).catch(() => null);
        if (!stat || !stat.isFile()) throw new Error(`Installed package is missing ${relative}`);
    }

    // The same read-only probe the launcher ships tells us which nodes the
    // package registers, so the server check does not depend on hard-coded ids.
    const probed = await runProcess(python, ['-s', '-B', PROBE, 'nodes', core, installed], {
        timeoutMs: 300000,
        onLog: console.log
    });
    const expected = JSON.parse(probed.trim()).nodes;
    if (!Array.isArray(expected) || expected.length === 0) throw new Error('Probe returned no node ids.');

    const port = await new Promise((resolve) => {
        const socket = net.createServer();
        socket.listen(0, '127.0.0.1', () => {
            const p = socket.address().port;
            socket.close(() => resolve(p));
        });
    });
    const bootstrap = path.join(root, 'run-isolated-comfy.py');
    const userDirectory = path.join(core, 'user');
    await fs.mkdir(userDirectory, { recursive: true });
    // Skip ComfyUI's recursive temp cleanup in this test. Artifacts are retained for review.
    const args = [
        path.join(core, 'main.py'),
        '--cpu',
        '--listen',
        '127.0.0.1',
        '--port',
        String(port),
        '--base-directory',
        core,
        '--user-directory',
        userDirectory,
        '--disable-auto-launch',
        '--disable-api-nodes',
        '--disable-all-custom-nodes',
        '--whitelist-custom-nodes',
        PACKAGE_DIR,
        '--database-url',
        'sqlite:///:memory:'
    ];
    await fs.writeFile(
        bootstrap,
        `import sys\nsys.dont_write_bytecode = True\nsys.path.insert(0, ${JSON.stringify(referenceDependencies)})\nsys.path.insert(0, ${JSON.stringify(dependencies)})\nsys.path.insert(0, ${JSON.stringify(core)})\nsys.argv = ${JSON.stringify(args)}\nimport main\nmain.cleanup_temp = lambda: None\nloop, server, start = main.start_comfyui()\nloop.run_until_complete(start())\n`,
        'utf8'
    );
    const server = spawn(python, ['-s', '-B', bootstrap], {
        cwd: root,
        windowsHide: true,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    });
    const output = [];
    server.stdout.on('data', (data) => output.push(data));
    server.stderr.on('data', (data) => output.push(data));
    const serverExit = new Promise((resolve) => {
        server.once('exit', resolve);
        server.once('error', (error) => {
            output.push(Buffer.from(error.message, 'utf8'));
            resolve();
        });
    });
    const base = `http://127.0.0.1:${port}`;
    try {
        let catalog;
        for (let attempt = 0; attempt < 90; attempt++) {
            try {
                const response = await fetch(`${base}/object_info`, { signal: AbortSignal.timeout(2000) });
                if (response.ok) {
                    catalog = await response.json();
                    break;
                }
            } catch {}
            if (server.exitCode !== null) throw new Error('Isolated ComfyUI exited during startup.');
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        if (!catalog) throw new Error('Isolated ComfyUI did not become ready.');
        const missing = expected.filter((name) => !catalog[name]);
        if (missing.length) throw new Error(`Registered node missing from the server: ${missing.join(', ')}`);
        const report = {
            installer: result,
            installed,
            nodes: expected,
            objectInfoCount: Object.keys(catalog).length
        };
        await fs.writeFile(path.join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
        console.log(`LIVE CHECK PASSED: ${path.join(root, 'report.json')}`);
    } finally {
        if (server.exitCode === null) server.kill();
        await serverExit;
        await fs.writeFile(path.join(root, 'comfy-server.log'), Buffer.concat(output));
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});

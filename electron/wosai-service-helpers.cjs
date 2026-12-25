'use strict';

/** Path-safety, receipt verification and process probes for the WOSAI service. */

const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { createLineDecoder } = require('./encoding.cjs');
const { WosaiError, fail, REPOSITORY, safeRelative } = require('./wosai-download.cjs');

const NODE_DIRECTORY = 'WOSAI-ComfyUI';
const RECEIPT = '.vlauncher-install.json';
const REQUIRED = [
    '__init__.py',
    'pyproject.toml',
    'requirements.txt',
    'extension.json',
    'nodes/__init__.py',
    'web/hub-bar.js'
];
const utf8 = (buffer) => new TextDecoder('utf-8', { fatal: true }).decode(buffer);
const hash = async (file) =>
    crypto
        .createHash('sha256')
        .update(await fsp.readFile(file))
        .digest('hex');
const exists = async (file) => {
    try {
        await fsp.lstat(file);
        return true;
    } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }
};

async function checkedPath(root, candidate) {
    const target = path.resolve(candidate);
    const relative = path.relative(root, target);
    if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
        fail('PATH_INVALID', `Path is outside the installation area: ${target}`);
    }
    let current = root;
    for (const part of relative.split(path.sep)) {
        current = path.join(current, part);
        try {
            if ((await fsp.lstat(current)).isSymbolicLink())
                fail('PATH_INVALID', `Symbolic links/junctions are not supported: ${current}`);
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    return target;
}

async function pathsFor(rootValue) {
    const root = await fsp.realpath(rootValue);
    const comfy = await checkedPath(root, path.join(root, 'ComfyUI'));
    if (
        !(await exists(path.join(comfy, 'main.py'))) ||
        !(await exists(path.join(comfy, 'comfy_api', 'latest', '__init__.py')))
    ) {
        fail(
            'ENVIRONMENT_INVALID',
            `ComfyUI with V3 API was not found in ${comfy}. Check the ComfyUI installation directory setting.`
        );
    }
    const customNodes = await checkedPath(root, path.join(comfy, 'custom_nodes'));
    if (!(await fsp.stat(customNodes)).isDirectory())
        fail('PATH_INVALID', 'custom_nodes is not a directory.');
    const target = await checkedPath(root, path.join(customNodes, NODE_DIRECTORY));
    const workspace = await checkedPath(root, path.join(root, '.vlauncher-wosai'));
    return {
        root,
        comfy,
        customNodes,
        target,
        workspace,
        pending: path.join(workspace, 'pending.json'),
        lock: path.join(workspace, 'install.lock')
    };
}

async function scanTree(directory) {
    const files = new Map();
    const directories = [];
    async function visit(current, prefix = '') {
        for (const entry of await fsp.readdir(current, { withFileTypes: true })) {
            const relative = prefix + entry.name;
            if (!safeRelative(relative)) fail('PATH_INVALID', `Unsupported filename: ${relative}`);
            const full = path.join(current, entry.name);
            const stat = await fsp.lstat(full);
            if (stat.isSymbolicLink())
                fail('PATH_INVALID', `Symbolic links/junctions are not supported: ${full}`);
            if (stat.isDirectory()) {
                directories.push(relative);
                await visit(full, `${relative}/`);
            } else if (stat.isFile()) files.set(relative, full);
            else fail('PATH_INVALID', `Unsupported filesystem entry: ${full}`);
        }
    }
    await visit(directory);
    return { files, directories };
}

/**
 * A copy that git, ComfyUI-Manager or a manual unzip put in place has no
 * receipt. It is still our project, so an update should replace it (keeping the
 * old folder as a backup) instead of refusing with "handle it manually".
 * Anything that is not our package name stays untouchable.
 */
async function adoptedInstall(target) {
    try {
        const project = utf8(
            await fsp.readFile(await checkedPath(target, path.join(target, 'pyproject.toml')))
        );
        if (!/^name\s*=\s*["']WOSAI-ComfyUI["']/m.test(project)) return null;
        return { version: project.match(/^version\s*=\s*["']([^"']+)["']/m)?.[1] || null };
    } catch (error) {
        return null;
    }
}

async function installedReceipt(target) {
    try {
        await checkedPath(target, path.join(target, RECEIPT));
        const record = JSON.parse(utf8(await fsp.readFile(path.join(target, RECEIPT))));
        if (
            record.format !== 1 ||
            record.repository !== REPOSITORY ||
            record.branch !== 'main' ||
            !/^[a-f0-9]{40}$/.test(record.commit) ||
            typeof record.version !== 'string' ||
            !Array.isArray(record.files) ||
            !record.files.length ||
            record.files.length > 10000
        )
            throw new Error('Invalid installation receipt');
        const seen = new Set();
        for (const file of record.files) {
            if (
                typeof file.path !== 'string' ||
                !safeRelative(file.path) ||
                file.path === RECEIPT ||
                !/^[a-f0-9]{64}$/.test(file.sha256) ||
                seen.has(file.path.toLowerCase())
            )
                throw new Error('Invalid managed-file inventory');
            seen.add(file.path.toLowerCase());
        }
        if (REQUIRED.some((file) => !seen.has(file))) throw new Error('Incomplete managed-file inventory');
        return record;
    } catch (error) {
        throw new WosaiError(
            'UNMANAGED_INSTALL',
            `The existing directory has no valid WOSAI Launcher installation receipt. Handle it manually: ${target}`
        );
    }
}

async function verifyInstalled(target, receipt) {
    const tree = await scanTree(target);
    for (const file of receipt.files) {
        if (!tree.files.has(file.path) || (await hash(tree.files.get(file.path))) !== file.sha256) {
            fail(
                'LOCAL_CHANGES',
                `A managed file was changed or removed. Preserve your changes before updating: ${path.join(target, file.path)}`
            );
        }
    }
    return tree;
}

function runProcess(executable, args, { cwd, env, timeoutMs = 120000, onLog = () => {} } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, {
            cwd,
            env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', ...env },
            windowsHide: true,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let output = '';
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            child.kill();
        }, timeoutMs);
        for (const stream of [child.stdout, child.stderr]) {
            const decoder = createLineDecoder();
            const append = (line) => {
                output = (output + line + '\n').slice(-65536);
                onLog(line);
            };
            stream.on('data', (data) => decoder.push(data).forEach(append));
            stream.on('end', () => decoder.flush().forEach(append));
        }
        child.on('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0 && !timedOut) resolve(output);
            else
                reject(
                    new Error(
                        `${timedOut ? 'Process timed out' : `Process exited with code ${code}`}\n${output}`
                    )
                );
        });
    });
}

async function externalComfyRunning(paths, python, runner = runProcess) {
    if (process.platform !== 'win32') return false;
    const script =
        "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop'; @(Get-CimInstance Win32_Process -Filter \"Name='python.exe' OR Name='pythonw.exe'\" | Select-Object CommandLine,ExecutablePath) | ConvertTo-Json -Compress";
    try {
        const output = await runner('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
            timeoutMs: 15000
        });
        const parsed = JSON.parse(output.trim() || '[]');
        const list = Array.isArray(parsed) ? parsed : [parsed];
        return list.some((item) => {
            const command = (item.CommandLine || '').replace(/\\/g, '/').toLowerCase();
            const executable = (item.ExecutablePath || '').toLowerCase();
            const main = path.join(paths.comfy, 'main.py').replace(/\\/g, '/').toLowerCase();
            return (
                command.includes(main) ||
                (/\bmain\.py\b/.test(command) && executable === python.toLowerCase())
            );
        });
    } catch (error) {
        throw new WosaiError(
            'PROCESS_CHECK_FAILED',
            `Unable to check running ComfyUI processes: ${error.message}`
        );
    }
}

module.exports = {
    RECEIPT,
    REQUIRED,
    utf8,
    hash,
    exists,
    checkedPath,
    pathsFor,
    scanTree,
    adoptedInstall,
    installedReceipt,
    verifyInstalled,
    runProcess,
    externalComfyRunning
};

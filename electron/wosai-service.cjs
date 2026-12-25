'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const {
    WosaiError,
    fail,
    REPOSITORY,
    REPO_URL,
    mirrorUrl,
    readJson,
    download,
    extractArchive
} = require('./wosai-download.cjs');

const {
    RECEIPT,
    REQUIRED,
    checkedPath,
    exists,
    utf8,
    hash,
    pathsFor,
    scanTree,
    adoptedInstall,
    installedReceipt,
    verifyInstalled,
    runProcess,
    externalComfyRunning
} = require('./wosai-service-helpers.cjs');

function createWosaiService(options) {
    let busy = false;
    let progress = null;
    let lastResult = null;
    const log = options.log || (() => {});
    const emit = (stage, extra = {}) => {
        progress = { stage, ...extra };
        options.onProgress?.(progress);
        if (extra.percent === undefined) log(`[WOSAI nodes] ${stage}`);
    };
    const runner = options.runProcess || runProcess;
    const network = options.network || {};
    const filesystemRename = options.rename || ((from, to) => fsp.rename(from, to));

    async function environment() {
        const paths = await pathsFor(options.getRoot());
        const settings = options.getSettings();
        const pythonInfo = require('./environment.cjs').resolvePython(paths.root, settings, fs);
        const python = pythonInfo.executable;
        if (!path.isAbsolute(python) || !(await exists(python)))
            fail('PYTHON_MISSING', `ComfyUI Python was not found: ${python}`);
        return { ...paths, settings, python, pythonInfo };
    }

    async function inspect(paths) {
        if (await exists(paths.pending))
            fail(
                'RECOVERY_REQUIRED',
                `An interrupted directory switch needs review. See ${paths.pending}; backups are retained in ${paths.workspace}.`
            );
        if (!(await exists(paths.target))) return { receipt: null, external: null };
        try {
            const receipt = await installedReceipt(paths.target);
            await verifyInstalled(paths.target, receipt);
            return { receipt, external: null };
        } catch (error) {
            if (error.code !== 'UNMANAGED_INSTALL') throw error;
            const external = await adoptedInstall(paths.target);
            if (!external) throw error;
            return { receipt: null, external };
        }
    }

    async function assertStopped(paths) {
        if (
            options.isComfyRunning() ||
            (await (options.externalComfyRunning || externalComfyRunning)(paths, paths.python, runner))
        ) {
            fail('COMFY_RUNNING', 'Stop ComfyUI before installing or updating nodes.');
        }
    }

    async function lockOwner(paths) {
        if (!(await exists(paths.lock))) return null;
        await checkedPath(paths.root, paths.lock);
        let owner;
        try {
            owner = JSON.parse(utf8(await fsp.readFile(paths.lock)));
        } catch {
            fail('RECOVERY_REQUIRED', `Inspect the incomplete installer lock manually: ${paths.lock}`);
        }
        if (!Number.isInteger(owner.pid) || owner.pid <= 0)
            fail('RECOVERY_REQUIRED', `Invalid installer lock: ${paths.lock}`);
        try {
            process.kill(owner.pid, 0);
            return owner;
        } catch (error) {
            if (error.code === 'ESRCH') return { ...owner, stale: true };
            return owner;
        }
    }

    async function getStatus() {
        let paths;
        try {
            paths = await environment();
            const owner = await lockOwner(paths);
            if (busy || (owner && !owner.stale))
                return {
                    state: 'busy',
                    code: 'BUSY',
                    installPath: paths.target,
                    canUpdate: false,
                    progress,
                    lastResult,
                    repositoryUrl: REPO_URL
                };
            const { receipt, external } = await inspect(paths);
            await assertStopped(paths);
            return {
                state: receipt ? 'installed' : 'notInstalled',
                code: 'READY',
                canUpdate: true,
                installPath: paths.target,
                version: receipt?.version,
                commit: receipt?.commit,
                repositoryUrl: REPO_URL,
                externalInstall: Boolean(external),
                externalVersion: external?.version || null,
                lastResult
            };
        } catch (error) {
            return {
                state: 'blocked',
                code: error.code || 'ENVIRONMENT_INVALID',
                message: error.message,
                installPath: paths?.target || '',
                canUpdate: false,
                repositoryUrl: REPO_URL,
                lastResult
            };
        }
    }

    async function move(paths, from, to) {
        await checkedPath(paths.root, from);
        await checkedPath(paths.root, to);
        if (await exists(to)) fail('PATH_INVALID', `Move destination already exists: ${to}`);
        await filesystemRename(from, to);
    }

    async function update() {
        if (busy) return { success: false, code: 'BUSY', message: 'An installation is already in progress.' };
        busy = true;
        lastResult = null;
        let paths, job, lock, backupPath;
        try {
            emit('checking');
            paths = await environment();
            await fsp.mkdir(paths.workspace, { recursive: true });
            const owner = await lockOwner(paths);
            if (owner && !owner.stale) fail('BUSY', 'Another launcher is installing nodes.');
            // Only this one exact stale lock file is removed; directories are never deleted.
            if (owner?.stale) await fsp.unlink(await checkedPath(paths.root, paths.lock));
            lock = await fsp.open(paths.lock, 'wx');
            await lock.writeFile(
                JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
                'utf8'
            );
            const { receipt, external } = await inspect(paths);
            await assertStopped(paths);
            // Python is an external process and cannot read Electron's virtual ASAR filesystem.
            const probe = path
                .join(__dirname, 'wosai-probe.py')
                .replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
            try {
                await runner(paths.python, ['-s', '-B', probe, 'environment', paths.comfy], {
                    cwd: paths.root,
                    onLog: log
                });
            } catch (error) {
                throw new WosaiError('ENVIRONMENT_INVALID', error.message);
            }
            emit('resolving');
            let metadata;
            try {
                metadata = await (network.readJson || readJson)(
                    `https://api.github.com/repos/${REPOSITORY}/commits/main`
                );
            } catch (error) {
                throw error instanceof WosaiError ? error : new WosaiError('DOWNLOAD_FAILED', error.message);
            }
            const commit = metadata.sha;
            if (!/^[a-f0-9]{40}$/.test(commit))
                fail('DOWNLOAD_FAILED', 'GitHub did not return a valid main commit.');
            if (receipt?.commit === commit) {
                emit('validating');
                try {
                    await runner(paths.python, ['-s', '-B', probe, 'nodes', paths.comfy, paths.target], {
                        cwd: paths.root,
                        onLog: log
                    });
                } catch (error) {
                    throw new WosaiError('VALIDATION_FAILED', error.message);
                }
                lastResult = {
                    success: true,
                    code: 'UP_TO_DATE',
                    version: receipt.version,
                    commit,
                    restartRequired: false
                };
                emit('complete');
                return lastResult;
            }
            job = path.join(paths.workspace, `${Date.now()}-${crypto.randomUUID()}`);
            await checkedPath(paths.root, job);
            await fsp.mkdir(job);
            const zip = path.join(job, 'source.zip');
            emit('downloading');
            try {
                await (network.download || download)(
                    mirrorUrl(`${REPO_URL}/archive/${commit}.zip`, paths.settings),
                    zip,
                    (detail) => emit('downloading', detail)
                );
            } catch (error) {
                throw error instanceof WosaiError ? error : new WosaiError('DOWNLOAD_FAILED', error.message);
            }
            emit('extracting');
            const staged = await extractArchive(zip, path.join(job, 'extracted'), commit);
            const tree = await scanTree(staged);
            if (tree.files.has(RECEIPT) || REQUIRED.some((file) => !tree.files.has(file)))
                fail('ARCHIVE_INVALID', 'The archive does not contain a complete WOSAI node package.');
            const project = utf8(await fsp.readFile(path.join(staged, 'pyproject.toml')));
            if (!/^name\s*=\s*["']WOSAI-ComfyUI["']/m.test(project))
                fail('ARCHIVE_INVALID', 'Unexpected node project identity.');
            const version = project.match(/^version\s*=\s*["']([^"']+)["']/m)?.[1];
            if (!version) fail('ARCHIVE_INVALID', 'Node package version is missing.');
            const files = [];
            for (const [relative, file] of tree.files)
                files.push({ path: relative, sha256: await hash(file) });
            const record = {
                format: 1,
                repository: REPOSITORY,
                branch: 'main',
                commit,
                version,
                installedAt: new Date().toISOString(),
                files
            };
            // Check the entire merge for conflicts before copying any user data or running pip.
            async function preserveData(copy) {
                if (!receipt) return;
                const oldTree = await verifyInstalled(paths.target, receipt);
                const managed = new Set(receipt.files.map((file) => file.path));
                const newFiles = new Set([...tree.files.keys()].map((name) => name.toLowerCase()));
                const newDirectories = new Set(tree.directories.map((name) => name.toLowerCase()));
                for (const directory of oldTree.directories) {
                    if (newFiles.has(directory.toLowerCase()))
                        fail('DATA_CONFLICT', `A new file would replace an existing directory: ${directory}`);
                }
                for (const [relative, source] of oldTree.files) {
                    if (relative === RECEIPT || managed.has(relative)) continue;
                    if (newFiles.has(relative.toLowerCase()) || newDirectories.has(relative.toLowerCase()))
                        fail('DATA_CONFLICT', `A new package path conflicts with a user file: ${relative}`);
                    const parts = relative.toLowerCase().split('/');
                    for (let i = 1; i < parts.length; i++)
                        if (newFiles.has(parts.slice(0, i).join('/')))
                            fail('DATA_CONFLICT', `A new file conflicts with user data: ${relative}`);
                    if (copy) {
                        const destination = await checkedPath(paths.root, path.join(staged, relative));
                        await fsp.mkdir(path.dirname(destination), { recursive: true });
                        await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
                    }
                }
                if (copy)
                    for (const directory of oldTree.directories)
                        await fsp.mkdir(await checkedPath(paths.root, path.join(staged, directory)), {
                            recursive: true
                        });
            }
            await preserveData(false);
            emit('dependencies');
            const pipArgs = [
                '-s',
                '-m',
                'pip',
                'install',
                '--disable-pip-version-check',
                '--no-input',
                '-r',
                path.join(staged, 'requirements.txt')
            ];
            if (paths.settings.usePypiMirror)
                pipArgs.push(
                    '--index-url',
                    paths.settings.pypiMirrorUrl || 'https://pypi.tuna.tsinghua.edu.cn/simple'
                );
            log(`[WOSAI nodes] ${JSON.stringify({ executable: paths.python, args: pipArgs })}`);
            try {
                await runner(paths.python, pipArgs, { cwd: paths.root, timeoutMs: 600000, onLog: log });
            } catch (error) {
                throw new WosaiError('DEPENDENCY_FAILED', error.message);
            }
            emit('validating');
            try {
                await runner(paths.python, ['-s', '-B', probe, 'nodes', paths.comfy, staged], {
                    cwd: paths.root,
                    onLog: log
                });
            } catch (error) {
                throw new WosaiError('VALIDATION_FAILED', error.message);
            }
            // Recheck immediately before switching; installation does not stop external processes.
            await assertStopped(paths);
            await inspect(paths);
            await preserveData(true);
            await fsp.writeFile(path.join(staged, RECEIPT), JSON.stringify(record, null, 2) + '\n', {
                encoding: 'utf8',
                flag: 'wx'
            });
            emit('installing');
            // A hand install has no receipt, but it still has to be moved aside so the
            // official folder can take its place; it stays in the job as the backup.
            backupPath = receipt || external ? path.join(job, 'backup') : undefined;
            await fsp.writeFile(
                paths.pending,
                JSON.stringify({ target: paths.target, staged, backupPath, commit }, null, 2) + '\n',
                { encoding: 'utf8', flag: 'wx' }
            );
            let backedUp = false;
            let installed = false;
            try {
                if (backupPath) {
                    await move(paths, paths.target, backupPath);
                    backedUp = true;
                }
                await move(paths, staged, paths.target);
                installed = true;
                await verifyInstalled(paths.target, record);
                await fsp.unlink(await checkedPath(paths.root, paths.pending));
            } catch (error) {
                try {
                    if (installed) await move(paths, paths.target, path.join(job, 'failed-install'));
                    if (backedUp) await move(paths, backupPath, paths.target);
                    await fsp.unlink(await checkedPath(paths.root, paths.pending));
                } catch (recoveryError) {
                    throw new WosaiError(
                        'RECOVERY_REQUIRED',
                        `Directory recovery needs manual attention. ${paths.pending}\n${recoveryError.message}`,
                        { backupPath }
                    );
                }
                throw new WosaiError(
                    'INSTALL_FAILED',
                    `Directory switch failed; the previous installation was preserved. ${error.message}`
                );
            }
            lastResult = {
                success: true,
                code: 'INSTALLED',
                version,
                commit,
                restartRequired: true,
                backupPath,
                retainedPath: job
            };
            emit('complete');
            log(`[WOSAI nodes] Installed ${version} (${commit}). Retained files: ${job}`);
            return lastResult;
        } catch (error) {
            const code = error.code === 'EEXIST' ? 'BUSY' : error.code;
            const known =
                /^[A-Z_]+$/.test(code || '') && !['ENOENT', 'EACCES', 'EPERM', 'EBUSY'].includes(code);
            lastResult = {
                success: false,
                code: known ? code : 'INSTALL_FAILED',
                message: error.message,
                retainedPath: job,
                backupPath: error.backupPath
            };
            emit('failed');
            log(`[WOSAI nodes] ${lastResult.code}: ${error.message}`);
            return lastResult;
        } finally {
            if (lock) {
                await lock.close().catch((error) => log(error.message));
                await fsp
                    .unlink(await checkedPath(paths.root, paths.lock))
                    .catch((error) => log(`[WOSAI nodes] Lock retained: ${error.message}`));
            }
            busy = false;
        }
    }

    async function directoryToOpen() {
        const paths = await pathsFor(options.getRoot());
        return (await exists(paths.target)) ? paths.target : paths.customNodes;
    }

    async function isInstalling() {
        if (busy) return true;
        // This check also serves old ComfyUI versions: do not require the V3 API to launch them.
        // A missing/not-yet-created ComfyUI root has no lock to find; realpath would
        // throw ENOENT and surface an unrelated error to start-comfy, so treat it as
        // "not installing".
        let root;
        try {
            root = await fsp.realpath(options.getRoot());
        } catch (_error) {
            return false;
        }
        const lock = await checkedPath(root, path.join(root, '.vlauncher-wosai', 'install.lock'));
        const owner = await lockOwner({ root, lock });
        return Boolean(owner && !owner.stale);
    }

    return { getStatus, update, directoryToOpen, isInstalling, isBusy: () => busy };
}

module.exports = {
    createWosaiService,
    pathsFor,
    scanTree,
    installedReceipt,
    verifyInstalled,
    runProcess,
    externalComfyRunning,
    RECEIPT
};

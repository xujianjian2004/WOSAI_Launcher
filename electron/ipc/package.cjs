'use strict';

// 整合包更新：manifest 预览 + 插件/依赖执行。内核与模型项在预览里给状态，执行阶段
// 标注 manual_required（它们各自属于独立的版本切换 / 模型下载流程，不在本轮实现）。
const fs = require('fs');
const path = require('path');
const manifest = require('../package-manifest.cjs');
const customNodes = require('../custom-nodes-service.cjs');
const envService = require('../env-service.cjs');
const environment = require('../environment.cjs');

// Single active apply task; the flag only guards against a second concurrent apply.
let activeTask = false;

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const {
        sendLog,
        getSettings,
        getComfyDir,
        getMainWindow,
        resolvePythonForSettings,
        isComfyRunning,
        isKernelBusy,
        isEnvBusy,
        isExtensionBusy
    } = ctx;

    function buildSnapshot() {
        const settings = getSettings();
        const comfyRoot = getComfyDir(settings);
        const source = path.join(comfyRoot, 'ComfyUI');
        const customNodesDir = path.join(source, 'custom_nodes');
        let plugins = [];
        let coreInfo = { currentRef: '', currentVersion: '' };
        try {
            // Lightweight plugin read: list dirs, check .git existence + remote.
            const all = fs
                .readdirSync(customNodesDir, { withFileTypes: true })
                .filter((e) => e.isDirectory() && !e.name.startsWith('.'));
            plugins = all.map((entry) => {
                const dirName = entry.name;
                const enabled = !dirName.toLowerCase().endsWith('.disabled');
                const name = enabled ? dirName : dirName.slice(0, -'.disabled'.length);
                const dirPath = path.join(customNodesDir, dirName);
                const hasGit = fs.existsSync(path.join(dirPath, '.git'));
                let url = '';
                if (hasGit) {
                    try {
                        const cfg = fs.readFileSync(path.join(dirPath, '.git', 'config'), 'utf8');
                        const m2 = cfg.match(/^\s*url\s*=\s*(.+)$/m);
                        if (m2) url = m2[1].trim();
                    } catch (_error) {
                        /* ignore */
                    }
                }
                return { dirName, name, url, enabled };
            });
        } catch (_error) {
            /* no custom_nodes */
        }
        // Core version: try git describe or rev-parse
        try {
            const { execFileSync } = require('child_process');
            const gitInfo = environment.resolveGit(comfyRoot, settings, fs, process.env);
            if (gitInfo.executable) {
                // execFileSync with an argument array: never routed through cmd.exe, so a
                // git path containing spaces or shell metacharacters cannot break out or
                // inject (the string form `execSync(\`${exe} rev-parse HEAD\`)` was).
                coreInfo.currentRef = execFileSync(gitInfo.executable, ['rev-parse', 'HEAD'], {
                    cwd: source,
                    timeout: 5000,
                    windowsHide: true,
                    encoding: 'utf8'
                }).trim();
                coreInfo.currentVersion = execFileSync(
                    gitInfo.executable,
                    ['describe', '--tags', '--always'],
                    { cwd: source, timeout: 5000, windowsHide: true, encoding: 'utf8' }
                ).trim();
            }
        } catch (_error) {
            /* git not available or not a repo */
        }
        return { plugins, core: coreInfo, envName: '', packageTarget: null };
    }

    // Preview: parse + verify + diff against environment (no package-list fetch).
    ipcMain.handle('package-preview', async (event, rawJson) => {
        try {
            const text = typeof rawJson === 'string' ? rawJson : JSON.stringify(rawJson);
            const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
            const dict = manifest.parseManifest(parsed);
            const integrity = manifest.verifyIntegrity(parsed);
            if (!integrity.ok)
                return {
                    ok: false,
                    code: 'INTEGRITY_FAIL',
                    message: `sha256 不匹配（实算 ${integrity.actual}）`
                };
            const snapshot = buildSnapshot();
            const result = manifest.diffManifest(dict, snapshot);
            return {
                ok: true,
                integrity: { declared: integrity.declared || null, verified: integrity.ok },
                ...result
            };
        } catch (error) {
            if (error instanceof manifest.ManifestError)
                return { ok: false, code: 'INVALID_MANIFEST', message: error.message };
            return { ok: false, code: 'PARSE_FAIL', message: error.message };
        }
    });

    // Apply: execute plugin items with status=to_apply; dependencies via pip install;
    // core/model remain manual.
    ipcMain.handle('package-apply', async (event, rawJson) => {
        if (activeTask) return { ok: false, code: 'BUSY', message: '已有任务在执行' };
        // Same gate as the extension page: pip replacing a .pyd/.dll that a running
        // ComfyUI has loaded dies halfway (WinError 5) after already uninstalling
        // what it replaced, leaving the shared venv half-mutated.
        if (typeof isComfyRunning === 'function' && isComfyRunning()) {
            return { ok: false, code: 'COMFY_RUNNING', message: '请先停止 ComfyUI 再应用整合包更新' };
        }
        if (typeof isExtensionBusy === 'function' && isExtensionBusy())
            return { ok: false, code: 'BUSY', message: '插件任务进行中，请稍后再试' };
        if (typeof isKernelBusy === 'function' && isKernelBusy())
            return { ok: false, code: 'BUSY', message: '内核升级进行中，请稍后再试' };
        if (typeof isEnvBusy === 'function' && isEnvBusy())
            return { ok: false, code: 'BUSY', message: '环境任务进行中，请稍后再试' };
        const settings = getSettings();
        const comfyRoot = getComfyDir(settings);
        // A snapshot restore rewrites the same custom_nodes and venv; the
        // per-pack restoring lock is the shared gate both directions.
        try {
            require('../env-snapshot.cjs').assertIdle(comfyRoot);
        } catch (error) {
            return { ok: false, code: error.code || 'RESTORING', message: error.message };
        }
        // Claim the single-flight lock synchronously, BEFORE the first await
        // (collectPackages can run for seconds): otherwise a concurrent apply passes
        // the guard and both mutate plugins/packages at the same time.
        activeTask = true;
        try {
            const text = typeof rawJson === 'string' ? rawJson : JSON.stringify(rawJson);
            const json = JSON.parse(text.replace(/^\uFEFF/, ''));
            const dict = manifest.parseManifest(json);
            // Apply must verify what preview verified: a manifest edited between the
            // two calls (or a different file) must not slip through unchecked.
            const integrity = manifest.verifyIntegrity(json);
            if (!integrity.ok)
                return {
                    ok: false,
                    code: 'INTEGRITY_FAIL',
                    message: `sha256 不匹配（实算 ${integrity.actual}）`
                };
            const snapshot = buildSnapshot();
            const result = manifest.diffManifest(dict, snapshot);

            const env = resolvePythonForSettings(settings);
            const gitExe = env.info.git.executable;
            const pythonExe = env.pythonExe;
            // Dependency items diff against the real package set (preview stays fast).
            if (pythonExe) {
                const freeze = await envService.collectPackages({ pythonExe });
                if (freeze.ok) snapshot.packages = freeze.packages;
            }

            const report = {
                started: true,
                total: 0,
                succeeded: 0,
                failed: 0,
                skipped: 0,
                manualRequired: 0,
                items: []
            };

            const emitProgress = (progress) => {
                const win = getMainWindow();
                if (win && !win.isDestroyed()) win.webContents.send('package-progress', progress);
            };

            // Plugins: install / update / enable / disable / uninstall
            const pluginItems = result.results.filter(
                (r) => r.kind === 'plugin' && r.status === manifest.STATUS.toApply
            );
            const depItems = result.results.filter(
                (r) => r.kind === 'dependency' && r.status === manifest.STATUS.toApply
            );

            const actionable = pluginItems.length + depItems.length;
            report.total = result.results.length;

            let done = 0;
            for (const item of pluginItems) {
                emitProgress({
                    type: 'item',
                    id: item.id,
                    title: item.title,
                    done,
                    total: actionable,
                    message: `插件: ${item.title}`
                });
                try {
                    const spec = item.raw.spec || item.raw.url;
                    const action = item.raw.action;
                    if (action === 'install' || (action === 'update' && item.reason === 'needs_install')) {
                        await customNodes.install({
                            comfyRoot,
                            gitExe,
                            pythonExe,
                            settings,
                            url: spec,
                            onLog: (line) => sendLog(`[Pkg] ${line}`, 'info')
                        });
                        report.succeeded++;
                    } else if (action === 'uninstall') {
                        customNodes.uninstall({ comfyRoot, dirName: item.raw.spec || item.detail });
                        report.succeeded++;
                    } else if (action === 'enable') {
                        customNodes.setEnabled({ comfyRoot, dirName: item.raw.spec, enabled: true });
                        report.succeeded++;
                    } else if (action === 'disable') {
                        customNodes.setEnabled({ comfyRoot, dirName: item.raw.spec, enabled: false });
                        report.succeeded++;
                    } else if (action === 'update') {
                        const updated = await customNodes.update({
                            comfyRoot,
                            gitExe,
                            pythonExe,
                            settings,
                            dirName: item.detail || item.raw.spec,
                            onLog: (line) => sendLog(`[Pkg] ${line}`, 'info')
                        });
                        customNodes.markUpdated({
                            comfyRoot,
                            dirName: item.detail || item.raw.spec,
                            hash: updated.hash
                        });
                        report.succeeded++;
                    }
                    report.items.push({ id: item.id, status: 'ok' });
                } catch (error) {
                    sendLog(`[Pkg] ${item.title}: ${error.message}`, 'error');
                    report.failed++;
                    report.items.push({ id: item.id, status: 'failed', message: error.message });
                }
                done++;
            }

            // Dependencies: pip install
            for (const item of depItems) {
                emitProgress({
                    type: 'item',
                    id: item.id,
                    title: item.title,
                    done,
                    total: actionable,
                    message: `依赖: ${item.title}`
                });
                if (!pythonExe) {
                    report.failed++;
                    report.items.push({ id: item.id, status: 'failed', message: 'Python 不可用' });
                    done++;
                    continue;
                }
                try {
                    const specs = item.raw.packages.map((p) => p.spec);
                    const mirrorUrl = settings.usePypiMirror ? settings.pypiMirrorUrl || '' : '';
                    const args = envService.pipArgs('install', ['--no-input', ...specs], mirrorUrl);
                    const pip = await envService.runStreaming(pythonExe, args, {
                        onLine: (line) => sendLog(`[Pkg] ${line}`, 'info'),
                        timeoutMs: 900000
                    });
                    if (pip.code === 0) {
                        report.succeeded++;
                        report.items.push({ id: item.id, status: 'ok' });
                    } else {
                        report.failed++;
                        report.items.push({
                            id: item.id,
                            status: 'failed',
                            message: `pip 退出码 ${pip.code}`
                        });
                    }
                } catch (error) {
                    sendLog(`[Pkg] ${item.title}: ${error.message}`, 'error');
                    report.failed++;
                    report.items.push({ id: item.id, status: 'failed', message: error.message });
                }
                done++;
            }

            // Manual: core, model, frozen deps
            for (const r of result.results) {
                if (
                    r.status === manifest.STATUS.manualRequired ||
                    r.status === manifest.STATUS.notApplicable
                ) {
                    report.manualRequired++;
                    report.items.push({
                        id: r.id,
                        status: 'manual',
                        reason: r.reason,
                        detail: r.detail || ''
                    });
                }
            }

            emitProgress({ type: 'done', ...report });
            customNodes.invalidateList();
            return { ok: true, ...report };
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message };
        } finally {
            activeTask = false;
        }
    });
};

// Read-only busy flag so other mutating tasks (extension tasks, snapshot
// restore) can refuse to start while a package apply is rewriting the install.
module.exports.isBusy = () => activeTask;

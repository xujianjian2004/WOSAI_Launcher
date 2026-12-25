'use strict';

/**
 * Staged installation of custom nodes and their Python requirements.
 * Extracted from custom-nodes-service.cjs to keep clone/deps bookkeeping
 * separate from listing, enable/disable and update logic.
 */

const path = require('path');
const fs = require('fs');
const { fail, run } = require('./child-run.cjs');
const {
    normalizeRepoUrl,
    dirNameFromUrl,
    firstLine,
    cloneCandidates,
    removeDirQuiet,
    clone
} = require('./custom-nodes-repos.cjs');

function createInstallService({ nodesDir }) {
    // Windows keeps every loaded .pyd/.dll open, so a pip install that replaces one
    // while ComfyUI is running dies with WinError 5 after having already uninstalled
    // whatever it replaced — a half-mutated venv, not a clean no-op. Surface that
    // specific failure with the locked file so the UI can say "stop ComfyUI first"
    // instead of dumping 60 lines of pip log.
    const PIP_LOCK_RE =
        /WinError\s*5|Access is denied|拒绝访问|being used by another process|正由另一进程使用/i;

    /** Map pip output to a DEPENDENCY_LOCKED error when a file was busy, else null. */
    function lockedDependencyError(output) {
        const text = String(output || '');
        if (!PIP_LOCK_RE.test(text)) return null;
        const file = (text.match(/['"]([^\s'"]*?(?:\.pyd|\.dll))['"]/i) || [])[1];
        const hint = file ? ` (${file.split(/[\\/]/).pop()})` : '';
        return Object.assign(
            new Error(
                `Dependency install failed: a file in the Python environment is locked by a running process${hint}. Stop ComfyUI and update this extension again.`
            ),
            { code: 'DEPENDENCY_LOCKED' }
        );
    }

    async function installDependencies({ dir, pythonExe, settings, onLog }) {
        const requirements = path.join(dir, 'requirements.txt');
        if (!fs.existsSync(requirements)) return { installed: false };
        if (!pythonExe) fail('MISSING_PYTHON', 'Python interpreter not found');
        const args = [
            '-s',
            '-m',
            'pip',
            'install',
            '--disable-pip-version-check',
            '--no-input',
            '-r',
            requirements
        ];
        const mirror =
            settings && settings.usePypiMirror
                ? settings.pypiMirrorUrl || 'https://pypi.tuna.tsinghua.edu.cn/simple'
                : '';
        if (mirror) args.push('--index-url', mirror);
        try {
            await run(pythonExe, args, { cwd: dir, timeoutMs: 900000, onLog });
        } catch (error) {
            const locked = lockedDependencyError(error.message);
            if (locked) {
                // Keep the pip tail for the console log (onLog already streamed it), but
                // report the short actionable sentence through the error channel.
                locked.pipOutput = error.message;
                throw locked;
            }
            // Mirror-lag defense (shared rule with the env page): "no matching
            // distribution" against a mirror is usually a sync delay, not a bad
            // requirement — retry once against the official index.
            if (!require('./env-service.cjs').needsOfficialFallback(error.message, mirror)) throw error;
            const OFFICIAL = require('./env-service.cjs').OFFICIAL_PYPI_INDEX;
            if (onLog) onLog(`[pip] 镜像源缺少目标版本（疑似同步滞后），回退官方 PyPI 重试：${OFFICIAL}`);
            await run(
                pythonExe,
                [
                    '-s',
                    '-m',
                    'pip',
                    'install',
                    '--disable-pip-version-check',
                    '--no-input',
                    '-r',
                    requirements,
                    '--index-url',
                    OFFICIAL
                ],
                { cwd: dir, timeoutMs: 900000, onLog }
            );
        }
        return { installed: true };
    }

    async function install({
        comfyRoot,
        gitExe,
        pythonExe,
        settings,
        url,
        onLog = () => {},
        onProgress = () => {}
    }) {
        if (!gitExe) fail('MISSING_GIT', 'Git is required to install extensions');
        const repo = normalizeRepoUrl(url);
        const dirName = dirNameFromUrl(repo);
        const root = nodesDir(comfyRoot);
        fs.mkdirSync(root, { recursive: true });
        const target = path.join(root, dirName);
        if (fs.existsSync(target)) fail('ALREADY_EXISTS', `${dirName} is already installed`);

        // Work in a staging folder and rename once, at the very end. Installing is
        // then all-or-nothing: no half-cloned node under the real name, and a
        // leftover from an interrupted run is simply cleared.
        const staging = path.join(root, `.vlauncher-installing-${dirName}`);
        if (fs.existsSync(staging)) await removeDirQuiet(staging);

        const candidates = cloneCandidates(repo, settings);

        // Clone owns 3..55%, dependency installation 55..95%, and the final stretch
        // is the post-checkout bookkeeping. Git prints its own percentages for the
        // heavy steps, but the number is also nudged forward on every output line and
        // on a timer so it keeps moving while a candidate silently times out.
        let percent = 3;
        let stage = 'clone';
        let lastReported = 0;
        const report = (nextStage, next, force = false) => {
            const ceiling = nextStage === 'clone' ? 50 : 92;
            stage = nextStage;
            percent = Math.max(percent, Math.min(next, ceiling));
            if (!force && Date.now() - lastReported < 900 && percent < ceiling) return;
            lastReported = Date.now();
            onProgress({ stage, percent });
        };
        onProgress({ stage, percent });
        const creep = setInterval(() => report(stage, percent + 1, true), 1500);

        const progressNoise =
            /^(remote:\s*)?(Enumerating|Counting|Compressing|Receiving|Resolving|Updating files|Checking out files|Total)/;
        const cloneLog = (line) => {
            if (!progressNoise.test(String(line).trim())) onLog(line.slice(0, 500));
            const hits = [
                ...String(line).matchAll(
                    /(?:Receiving objects|Resolving deltas|Updating files|Checking out files):\s+(\d+)%/g
                )
            ];
            if (hits.length) {
                const gitPercent = Math.max(...hits.map((hit) => Number(hit[1])));
                report('clone', 5 + Math.round(gitPercent * 0.5));
            } else if (String(line).trim()) {
                report('clone', percent + 1);
            }
        };

        try {
            let lastError = null;
            let cloned = false;
            for (let index = 0; index < candidates.length && !cloned; index += 1) {
                const candidate = candidates[index];
                const label = index === 0 ? 'Cloning' : 'Retrying clone';
                onLog(`[Extensions] ${label} (${index + 1}/${candidates.length}): ${candidate}`);
                try {
                    // A blocked direct connection stays silent, a healthy one streams
                    // progress; the idle timeout tells them apart in about a minute.
                    const idleTimeout = /^https?:\/\/(www\.)?github\.com\//i.test(candidate) ? 60000 : 90000;
                    await clone(gitExe, candidate, staging, cloneLog, idleTimeout);
                    cloned = true;
                } catch (error) {
                    lastError = error;
                    onLog(`[Extensions] Attempt failed: ${firstLine(error.message)}`);
                    if (fs.existsSync(staging) && !(await removeDirQuiet(staging))) {
                        fail(
                            'TARGET_LOCKED',
                            `Could not clear the partial download of ${dirName}; close any program using it and try again`
                        );
                    }
                }
            }
            if (!cloned) {
                fail('CLONE_FAILED', lastError ? firstLine(lastError.message) : 'clone failed');
            }

            report('deps', 55, true);
            const depsLog = (line) => {
                onLog(line);
                if (
                    /^(Collecting|Downloading|Installing collected packages|Building wheel)/.test(
                        String(line).trim()
                    )
                ) {
                    report('deps', percent + 2, true);
                }
            };
            const deps = await installDependencies({ dir: staging, pythonExe, settings, onLog: depsLog });
            if (fs.existsSync(target)) fail('ALREADY_EXISTS', `${dirName} is already installed`);
            // The clone may have come through an accelerator; keep origin canonical so
            // the mirror path never ends up in .git/config or in the UI.
            try {
                await run(gitExe, ['-C', staging, 'remote', 'set-url', 'origin', repo], {
                    timeoutMs: 30000,
                    onLog
                });
            } catch (error) {
                onLog(`[Extensions] Could not reset origin: ${firstLine(error.message)}`);
            }
            try {
                fs.renameSync(staging, target);
            } catch (error) {
                fail(
                    'TARGET_LOCKED',
                    `Could not move ${dirName} into custom_nodes: ${firstLine(error.message)}`
                );
            }
            onProgress({ stage: 'done', percent: 100 });
            return { ok: true, name: dirName, dirName, dependenciesInstalled: deps.installed };
        } catch (error) {
            // Nothing is installed unless the whole chain succeeded.
            await removeDirQuiet(staging);
            throw error;
        } finally {
            clearInterval(creep);
        }
    }

    return { install, installDependencies, lockedDependencyError };
}

module.exports = { createInstallService };

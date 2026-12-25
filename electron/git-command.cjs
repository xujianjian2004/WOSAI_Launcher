'use strict';

/**
 * Validated git execution for the renderer-facing `git-command` IPC channel.
 *
 * Git is an execution primitive (`-c core.pager=<cmd>`, `--git-dir`, `config`,
 * `ext::` transports), so command strings are never shelled out and never
 * passed through unchecked. Keeping validation, proxy rewriting and execution
 * here makes the security boundary directly unit-testable.
 */
const { spawn } = require('child_process');
const { gitProcessEnv } = require('./child-run.cjs');

const MAX_STDOUT_BYTES = 4 * 1024 * 1024;
const MAX_STDERR_BYTES = 256 * 1024;

const GIT_ALLOWED_SUBCOMMANDS = new Set([
    'status',
    'rev-parse',
    'log',
    'describe',
    'cat-file',
    'ls-files',
    'show-ref',
    'remote',
    'branch',
    'tag',
    'fetch',
    'pull',
    'checkout',
    'rev-list',
    'for-each-ref',
    'config'
]);
const GIT_DENY_TOKENS =
    /^(-c$|-C$|--git-dir|--work-tree|--exec-path|--namespace|--super-prefix|-p$|--upload-pack|--receive-pack|--output|--file)/;
const GIT_EXT_TRANSPORT = /(^|\s)ext::|\S::/;
const GITHUB_ORIGIN = 'https://github.com/';

// `config` is only allowed in read mode; writing config could plant
// core.pager etc. for a later invocation. `--get-all` / `--get-regexp` are
// read modes too — `originTracksBranches` needs `--get-all` to read the
// origin refspec, and rejecting it silently degraded every fetch to the
// explicit-refspec fallback.
const GIT_CONFIG_READ_MODES = /^(?:--get|--get-all|--get-regexp|-l|--list|list)$/i;
// Write modes are refused wherever they appear, not just in args[1]: git
// rejects "read mode + write mode" itself, but the boundary must not depend
// on the installed git version's argument parsing.
const GIT_CONFIG_WRITE_MODES =
    /^(--add|--unset|--unset-all|--replace-all|--append|--edit|--rename-section|--remove-section)$/i;

/** Return a validated argv array, or throw with a stable message. */
function validateGitArgs(command) {
    if (typeof command !== 'string' || !command.trim()) {
        throw new Error('git-command: 无效的命令字符串');
    }
    const args = command.trim().split(/\s+/);
    if (!GIT_ALLOWED_SUBCOMMANDS.has(args[0])) {
        throw new Error(`git-command: 不支持的子命令 ${args[0]}`);
    }
    if (args[0] === 'config') {
        if (!GIT_CONFIG_READ_MODES.test(args[1] || '')) {
            throw new Error('git-command: config 仅允许读取');
        }
        if (args.some((a) => GIT_CONFIG_WRITE_MODES.test(a))) {
            throw new Error('git-command: config 仅允许读取');
        }
    }
    // `remote` is read-only too: set-url/add/remove would repoint the checkout's
    // origin, and the next fetch/update would pull (and pip-install) foreign code.
    if (args[0] === 'remote' && args.length > 1 && !/^(?:-v|--verbose|get-url|show)$/.test(args[1])) {
        throw new Error('git-command: remote 仅允许读取');
    }
    if (args.some((a) => GIT_DENY_TOKENS.test(a))) {
        throw new Error('git-command: 检测到不安全的 git 选项');
    }
    if (args.some((a) => GIT_EXT_TRANSPORT.test(a))) {
        throw new Error('git-command: 检测到不安全的 git 传输地址');
    }
    return args;
}

/**
 * Rewrite GitHub URLs for this invocation only via `git -c
 * url.<prefix>.insteadOf=...`. Mutating .git/config with `remote set-url` left
 * a proxy URL behind permanently whenever the launcher crashed mid-fetch.
 */
function buildProxyArgs(args, gitMirrorUrl = '') {
    let mirrorBase = '';
    try {
        const parsed = new URL(String(gitMirrorUrl));
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            mirrorBase = parsed.toString().replace(/\/$/, '');
        }
    } catch (_error) {
        /* invalid mirror URL: skip rewriting */
    }
    if (!mirrorBase || args[0] === 'remote') return args;
    return ['-c', `url.${mirrorBase}/${GITHUB_ORIGIN}.insteadOf=${GITHUB_ORIGIN}`, ...args];
}

function runGitCommand({ gitExe, cwd, env, args, timeoutMs = 30000 }) {
    return new Promise((resolve, reject) => {
        let child;
        try {
            child = spawn(gitExe, args, {
                cwd,
                env: gitProcessEnv(env || {}),
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe']
            });
        } catch (error) {
            reject(
                Object.assign(new Error(`Command failed (spawn): ${error.message}`), { code: 'GIT_SPAWN' })
            );
            return;
        }
        let stdout = '';
        let stdoutBytes = 0;
        let stderr = '';
        let settled = false;
        let overflow = false;

        const finish = (error, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (error) {
                console.error(`[Git Command] Error: ${error.message}`);
                reject(error);
            } else resolve(value);
        };
        const abort = (tag, code) => {
            if (settled) return;
            child.kill();
            const errorMsg = `Command failed (${tag}): ${stderr || stdout || tag}`;
            finish(Object.assign(new Error(errorMsg), { code }));
        };
        const timer = setTimeout(() => abort('TIMEOUT', 'GIT_TIMEOUT'), timeoutMs);

        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
            if (overflow) return;
            const nextBytes = Buffer.byteLength(chunk, 'utf8');
            if (stdoutBytes + nextBytes > MAX_STDOUT_BYTES) {
                overflow = true;
                abort('OUTPUT_LIMIT', 'GIT_OUTPUT_LIMIT');
                return;
            }
            stdoutBytes += nextBytes;
            stdout += chunk;
        });
        child.stderr.on('data', (chunk) => {
            // Errors only need the tail; progress output from large fetches stays bounded.
            stderr = (stderr + chunk).slice(-MAX_STDERR_BYTES);
        });
        child.on('error', (error) => {
            finish(
                Object.assign(new Error(`Command failed (spawn): ${error.message}`), {
                    code: error.code || 'GIT_SPAWN'
                })
            );
        });
        child.on('close', (code) => {
            if (settled) return;
            if (code === 0) {
                finish(null, stdout.trim());
                return;
            }
            const errorMsg = `Command failed (exit code ${code}): ${stderr || stdout || `exit code ${code}`}`;
            finish(Object.assign(new Error(errorMsg), { code }));
        });
    });
}

/** Full handler pipeline: validate → optional proxy rewrite → bounded exec. */
async function execute({ command, comfyDir, gitExe, env, settings = {} }) {
    const fs = require('fs');
    const args = validateGitArgs(command);
    if (!gitExe || !fs.existsSync(gitExe)) {
        const errMsg = gitExe
            ? `Git 可执行文件不存在: ${gitExe}`
            : '找不到 Git。请安装 Git for Windows，或在设置中指定 git.exe 路径。';
        console.error(`[Git Command] ${errMsg}`);
        throw new Error(errMsg);
    }
    if (!fs.existsSync(comfyDir)) {
        const errMsg = `ComfyUI 目录不存在: ${comfyDir}`;
        console.error(`[Git Command] ${errMsg}`);
        throw new Error(errMsg);
    }
    const useGitMirror = settings.useGithubMirror || settings.useGitHubProxy;
    const needsProxy = useGitMirror && (args[0] === 'fetch' || args[0] === 'pull');
    const finalArgs = needsProxy
        ? buildProxyArgs(args, settings.githubMirrorUrl || 'https://ghproxy.net/')
        : args;
    const isNetwork = args[0] === 'fetch' || args[0] === 'pull';
    return runGitCommand({
        gitExe,
        cwd: comfyDir,
        env,
        args: finalArgs,
        timeoutMs: isNetwork ? 120000 : 30000
    });
}

module.exports = {
    GIT_ALLOWED_SUBCOMMANDS,
    validateGitArgs,
    buildProxyArgs,
    runGitCommand,
    execute
};

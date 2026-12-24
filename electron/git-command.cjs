'use strict';

/**
 * Validated git execution for the renderer-facing `git-command` IPC channel.
 *
 * Git is an execution primitive (`-c core.pager=<cmd>`, `--git-dir`, `config`,
 * `ext::` transports), so command strings are never shelled out and never
 * passed through unchecked. Keeping validation, proxy rewriting and execution
 * here makes the security boundary directly unit-testable.
 */
const { execFile } = require('child_process');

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

/** Return a validated argv array, or throw with a stable message. */
function validateGitArgs(command) {
    if (typeof command !== 'string' || !command.trim()) {
        throw new Error('git-command: 无效的命令字符串');
    }
    const args = command.trim().split(/\s+/);
    if (!GIT_ALLOWED_SUBCOMMANDS.has(args[0])) {
        throw new Error(`git-command: 不支持的子命令 ${args[0]}`);
    }
    // `config` is only allowed in read mode (get/list); writing config could
    // plant core.pager etc. for a later invocation.
    if (args[0] === 'config' && !/^(?:--?get|-l|--list|list)$/i.test(args[1] || '')) {
        throw new Error('git-command: config 仅允许读取');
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
    return new Promise((res, rej) => {
        execFile(
            gitExe,
            args,
            {
                cwd,
                env,
                maxBuffer: 1024 * 1024 * 10,
                timeout: timeoutMs,
                windowsHide: true
            },
            (error, stdout, stderr) => {
                if (error) {
                    const tag = error.killed ? 'TIMEOUT' : `exit code ${error.code}`;
                    const errorMsg = `Command failed (${tag}): ${stderr || stdout || error.message}`;
                    console.error(`[Git Command] Error: ${errorMsg}`);
                    rej(
                        Object.assign(new Error(errorMsg), {
                            code: error.killed ? 'GIT_TIMEOUT' : error.code
                        })
                    );
                } else {
                    res(stdout.trim());
                }
            }
        );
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
    const needsProxy = useGitMirror && (args[0] === 'fetch' || args[0] === 'pull' || args[0] === 'clone');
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

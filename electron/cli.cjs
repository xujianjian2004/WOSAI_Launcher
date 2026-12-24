'use strict';

/**
 * Headless CLI with JSON output (adapted from ComfyUI-Mie-Package-Launcher
 * core/cli). The goal is automation/agent integration: every command prints a
 * single machine-parseable JSON object and returns a semantic exit code, so a
 * script or AI agent can drive the launcher without the GUI.
 *
 * The router is pure: it takes an injected `deps` context (settings resolvers,
 * service modules, stdout sink) and returns an exit code. That keeps the whole
 * contract unit-testable without Electron. main.cjs wires a thin real context.
 *
 * Exit codes (stable, documented in --help):
 *   0 success / healthy
 *   1 generic error
 *   2 already running
 *   3 not running
 *   4 up to date
 *   5 partial failure
 *   9 invalid arguments / unknown command
 *  10 invalid manifest
 *  11 source unreachable / offline
 *  12 environment not installed
 */

const EXIT = {
    OK: 0,
    ERROR: 1,
    ALREADY_RUNNING: 2,
    NOT_RUNNING: 3,
    UP_TO_DATE: 4,
    PARTIAL: 5,
    BAD_ARGS: 9,
    INVALID_MANIFEST: 10,
    UNREACHABLE: 11,
    NOT_INSTALLED: 12
};

const COMMANDS = ['status', 'info', 'paths', 'plugins', 'validate-manifest', 'help'];

const HELP = {
    usage: 'wosai-launcher --wosai-cli <command> [options]',
    commands: {
        status: 'Installed + running state as JSON. exit 0 installed, 12 not installed.',
        info: 'Full environment description (layout, python, git) as JSON.',
        paths: 'Launcher dir, comfy root, resolved python/git as JSON.',
        plugins: 'Installed custom_nodes as a JSON array. exit 12 if not installed.',
        'validate-manifest': 'Parse/verify a manifest file: --file <path>. exit 10 invalid.',
        help: 'Print this help JSON. exit 0.'
    },
    exitCodes: EXIT,
    note: 'Run via `ELECTRON_RUN_AS_NODE=1 <exe> --wosai-cli status` on a packaged GUI build so stdout is a real console.'
};

function parseFlags(argv) {
    const flags = {};
    const positional = [];
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        if (token === '--json') {
            flags.json = true;
            continue;
        }
        if (token.startsWith('--')) {
            flags[token.slice(2)] = argv[i + 1];
            i += 1;
            continue;
        }
        positional.push(token);
    }
    return { flags, positional };
}

function emit(deps, payload) {
    deps.out(JSON.stringify(payload, null, deps.pretty === false ? 0 : 2));
}

async function run(argv, deps) {
    const { flags, positional } = parseFlags(argv);
    const command = positional[0] || 'help';

    if (command === 'help') {
        emit(deps, { ok: true, command: 'help', ...HELP });
        return EXIT.OK;
    }
    if (!COMMANDS.includes(command)) {
        emit(deps, {
            ok: false,
            command,
            code: 'UNKNOWN_COMMAND',
            message: `unknown command: ${command}`,
            allowed: COMMANDS
        });
        return EXIT.BAD_ARGS;
    }

    try {
        if (command === 'status') return status(deps);
        if (command === 'info') return info(deps);
        if (command === 'paths') return paths(deps);
        if (command === 'plugins') return await plugins(deps);
        if (command === 'validate-manifest') return validateManifest(deps, flags);
    } catch (error) {
        emit(deps, { ok: false, command, code: error.code || 'ERROR', message: error.message });
        return EXIT.ERROR;
    }
    emit(deps, { ok: false, command, code: 'NOT_IMPLEMENTED', message: `${command} not implemented` });
    return EXIT.ERROR;
}

function status(deps) {
    const comfyDir = deps.getComfyDir();
    const installed = deps.isInstalled(comfyDir);
    emit(deps, {
        ok: true,
        command: 'status',
        installed,
        running: deps.isRunning(),
        comfyDir,
        version: deps.version()
    });
    return installed ? EXIT.OK : EXIT.NOT_INSTALLED;
}

function info(deps) {
    const comfyDir = deps.getComfyDir();
    const env = deps.describeEnvironment(comfyDir);
    emit(deps, {
        ok: true,
        command: 'info',
        comfyDir,
        layout: env.layout,
        python: env.python.executable,
        pythonSource: env.python.source,
        git: env.git.executable,
        gitSource: env.git.source
    });
    return EXIT.OK;
}

function paths(deps) {
    emit(deps, {
        ok: true,
        command: 'paths',
        launcherDir: deps.getLauncherDir(),
        comfyDir: deps.getComfyDir(),
        settingsPath: deps.configPath
    });
    return EXIT.OK;
}

async function plugins(deps) {
    const comfyDir = deps.getComfyDir();
    if (!deps.isInstalled(comfyDir)) {
        emit(deps, { ok: true, command: 'plugins', installed: false, items: [] });
        return EXIT.NOT_INSTALLED;
    }
    // gitExe enables per-node hash/branch info; without it the listing still works
    // but those fields stay empty.
    const result = await deps.listPlugins(comfyDir, deps.gitExe ? deps.gitExe() : '');
    emit(deps, {
        ok: result.ok !== false,
        command: 'plugins',
        count: (result.items || []).length,
        items: result.items || []
    });
    return EXIT.OK;
}

function validateManifest(deps, flags) {
    const file = flags.file;
    if (!file) {
        emit(deps, {
            ok: false,
            command: 'validate-manifest',
            code: 'NO_FILE',
            message: '--file <path> required'
        });
        return EXIT.BAD_ARGS;
    }
    const text = deps.readFile(file);
    if (text == null) {
        emit(deps, {
            ok: false,
            command: 'validate-manifest',
            code: 'READ_FAILED',
            message: `cannot read ${file}`
        });
        return EXIT.BAD_ARGS;
    }
    let json;
    try {
        json = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    } catch (error) {
        emit(deps, { ok: false, command: 'validate-manifest', code: 'INVALID_JSON', message: error.message });
        return EXIT.INVALID_MANIFEST;
    }
    try {
        const parsed = deps.parseManifest(json);
        const integrity = deps.verifyIntegrity(json);
        emit(deps, {
            ok: true,
            command: 'validate-manifest',
            id: parsed.id,
            name: parsed.name,
            items: parsed.items.length,
            integrity
        });
        return EXIT.OK;
    } catch (error) {
        emit(deps, {
            ok: false,
            command: 'validate-manifest',
            code: 'INVALID_MANIFEST',
            message: error.message
        });
        return EXIT.INVALID_MANIFEST;
    }
}

module.exports = { run, EXIT, COMMANDS, HELP, parseFlags };

'use strict';

/**
 * Headless CLI branch (`--wosai-cli <command>`): prints JSON and exits without
 * starting the GUI. ComfyUI truth comes from the pidfile the GUI session leaves
 * behind (alive-checked); full identity confirmation needs PowerShell CIM and
 * is too slow for a status heartbeat.
 */
function runCliBranch({ argv, app, logSink, getLauncherDir, getComfyDir, getSettings, configPath }) {
    if (!argv.includes('--wosai-cli')) return false;
    const path = require('path');
    const fs = require('fs');
    const environment = require('./environment.cjs');
    const cli = require('./cli.cjs');
    const packageManifest = require('./package-manifest.cjs');
    const customNodesCli = require('./custom-nodes-service.cjs');
    const cliDeps = {
        out: (text) => process.stdout.write(text + '\n'),
        version: () => {
            try {
                return app.getVersion();
            } catch (_e) {
                return '';
            }
        },
        getLauncherDir,
        getComfyDir: (s) => getComfyDir(s || getSettings()),
        describeEnvironment: (c) => environment.describe(c, getSettings(), fs, process.env),
        configPath,
        isRunning: () => {
            try {
                const identity = require('./comfy-identity.cjs');
                return Boolean(identity.peekPidfile(identity.pidfilePath(getLauncherDir())));
            } catch (_e) {
                return false;
            }
        },
        isInstalled: (c) =>
            environment.looksLikeComfyRoot(c, fs) || fs.existsSync(path.join(c, 'ComfyUI', 'main.py')),
        gitExe: () =>
            environment.resolveGit(getComfyDir(getSettings()), getSettings(), fs, process.env).executable,
        listPlugins: (c, gitExe) => customNodesCli.list({ comfyRoot: c, gitExe: gitExe || '' }),
        readFile: (f) => {
            try {
                return fs.readFileSync(f, 'utf8');
            } catch (_e) {
                return null;
            }
        },
        parseManifest: (j) => packageManifest.parseManifest(j),
        verifyIntegrity: (j) => packageManifest.verifyIntegrity(j)
    };
    const cliIndex = argv.indexOf('--wosai-cli');
    // app.exit (not process.exit): slower commands (plugins) outlive Chromium
    // bootstrap, and tearing down the raw process mid-GPU-init crashes (exit 3).
    cli.run(argv.slice(cliIndex + 1), cliDeps)
        .then((code) => {
            try {
                logSink.flush();
            } catch (_e) {}
            app.exit(code || 0);
        })
        .catch(() => {
            try {
                logSink.flush();
            } catch (_e) {}
            app.exit(1);
        });
    return true;
}

module.exports = { runCliBranch };

'use strict';

/**
 * Multi-environment model (source of truth = the active environment).
 *
 * Design (option A, chosen): a launcher can manage several ComfyUI installs.
 * The settings carry `environments: Env[]` + `activeEnvId`. The **active entry is
 * authoritative** for the paths (comfyDir/pythonPath/gitPath); the legacy
 * top-level fields are a *derived view* so that every existing resolver keeps
 * working unchanged.
 *
 * The choke point is `getSettings()` in main.cjs, which returns
 * `expandActive(normalize(raw))`. Because every resolver (getComfyDir,
 * describeEnvironment, models, plugins, install…) reads through getSettings or a
 * settings object that came from it, switching the active environment flips the
 * whole app with zero changes to those code paths.
 *
 * On the way back to disk, `collapseActive()` writes whatever the top-level view
 * currently shows (i.e. the user's edits to the active env's paths in Settings)
 * into `environments[activeEnvId]`, so a save round-trips consistently.
 *
 * Pure + side-effect-free → fully unit-tested (no Electron, no fs).
 */

const DEFAULT_ENV_NAME = '默认环境';

/**
 * Collapse runs of backslashes that sneak in through hand-typed or hand-edited
 * config values (D:\\Comfy\\x → D:\Comfy\x). A leading UNC pair is preserved.
 * Forward slashes are left untouched. Also strips control characters (CR/LF/NUL/
 * U+2028…): every environment path — top-level AND each roster entry — funnels
 * through here on load, add, switch and save, so this is the single choke point
 * that guarantees a newline injected via save-settings can never reach a spawn
 * argv or a generated .bat, regardless of which code path persisted it. Real
 * Windows paths never contain control chars; `& " %` are left intact and neutral
 * at the .bat sink (git-safe-dir cmdSafe) instead.
 */
function tidyWinPath(p) {
    if (typeof p !== 'string' || !p) return '';
    const unc = p.startsWith('\\\\');
    let s = p.replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, '').replace(/\\{2,}/g, '\\');
    if (unc) s = '\\' + s;
    return s;
}

function cloneEnv(env) {
    return {
        id: env.id,
        name: typeof env.name === 'string' && env.name ? env.name : DEFAULT_ENV_NAME,
        comfyDir: tidyWinPath(env.comfyDir || ''),
        pythonPath: tidyWinPath(env.pythonPath || ''),
        gitPath: tidyWinPath(env.gitPath || '')
    };
}

/**
 * Ensure a valid environments[] + activeEnvId, migrating a legacy single install
 * into `environments[0]`. Idempotent.
 */
function normalize(settings) {
    const out = { ...settings };
    // Sanitize the flat view FIRST, so both the legacy promote below and the
    // align step feed clean paths into the environments roster.
    for (const key of ['comfyDir', 'pythonPath', 'gitPath', 'modelsPath', 'wosaiPluginPath']) {
        if (typeof out[key] === 'string') out[key] = tidyWinPath(out[key]);
    }
    let envs = Array.isArray(out.environments)
        ? out.environments.filter((e) => e && typeof e.id === 'string' && e.id).map(cloneEnv)
        : [];

    if (!envs.length) {
        // Legacy: promote the flat paths into a single default environment.
        envs = [
            cloneEnv({
                id: 'default',
                name: DEFAULT_ENV_NAME,
                comfyDir: out.comfyDir,
                pythonPath: out.pythonPath,
                gitPath: out.gitPath
            })
        ];
    }

    const hasActive = typeof out.activeEnvId === 'string' && envs.some((e) => e.id === out.activeEnvId);
    const activeEnvId = hasActive ? out.activeEnvId : envs[0].id;

    // On first-ever normalize (no prior environments key), align the active env's
    // paths with the legacy top-level so expandActive is a true no-op afterward.
    if (!Array.isArray(settings.environments)) {
        envs = envs.map((e) =>
            e.id === activeEnvId
                ? {
                      ...e,
                      comfyDir: out.comfyDir || e.comfyDir,
                      pythonPath: out.pythonPath || e.pythonPath,
                      gitPath: out.gitPath || e.gitPath
                  }
                : e
        );
    }

    out.environments = envs;
    out.activeEnvId = activeEnvId;
    return out;
}

/** Return the settings with the active env's paths surfaced onto the top level. */
function expandActive(settings) {
    const n = normalize(settings);
    const active = n.environments.find((e) => e.id === n.activeEnvId);
    const out = active
        ? {
              ...n,
              comfyDir: active.comfyDir || '',
              pythonPath: active.pythonPath || '',
              gitPath: active.gitPath || ''
          }
        : n;
    // Return fresh container arrays so a caller that mutates the result (or the
    // settings memoized in getSettings) can never corrupt a shared/cached array.
    out.modelLibraries = Array.isArray(out.modelLibraries)
        ? out.modelLibraries.map((l) => ({ ...l, mapping: { ...(l.mapping || {}) } }))
        : [];
    return out;
}

/** Persist top-level path edits back into the active environment before saving. */
function collapseActive(settings) {
    const n = normalize(settings);
    const activeId = n.activeEnvId;
    const environments = n.environments.map((e) =>
        e.id === activeId
            ? {
                  ...e,
                  comfyDir: tidyWinPath(settings.comfyDir || ''),
                  pythonPath: tidyWinPath(settings.pythonPath || ''),
                  gitPath: tidyWinPath(settings.gitPath || '')
              }
            : e
    );
    return { ...settings, environments, activeEnvId: activeId };
}

function addEnvironment(settings, env, idFactory) {
    const n = normalize(settings);
    const makeId =
        idFactory || (() => `env-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
    const id = env.id || makeId();
    const newEnv = cloneEnv({
        id,
        name: env.name || `环境 ${n.environments.length + 1}`,
        comfyDir: env.comfyDir || '',
        pythonPath: env.pythonPath || '',
        gitPath: env.gitPath || ''
    });
    return { ...n, environments: [...n.environments, newEnv] };
}

function setActive(settings, id) {
    const n = normalize(settings);
    if (!n.environments.some((e) => e.id === id)) return n;
    return { ...n, activeEnvId: id };
}

function removeEnvironment(settings, id) {
    const n = normalize(settings);
    if (n.environments.length <= 1) return n; // never leave zero environments
    const environments = n.environments.filter((e) => e.id !== id);
    let activeEnvId = n.activeEnvId;
    if (activeEnvId === id) activeEnvId = environments[0].id;
    return { ...n, environments, activeEnvId };
}

function renameEnvironment(settings, id, name) {
    const n = normalize(settings);
    const clean = String(name || '')
        .trim()
        .slice(0, 60);
    const environments = n.environments.map((e) => (e.id === id && clean ? { ...e, name: clean } : e));
    return { ...n, environments };
}

function list(settings) {
    const n = normalize(settings);
    return { environments: n.environments, activeEnvId: n.activeEnvId };
}

module.exports = {
    DEFAULT_ENV_NAME,
    tidyWinPath,
    normalize,
    expandActive,
    collapseActive,
    addEnvironment,
    setActive,
    removeEnvironment,
    renameEnvironment,
    list
};

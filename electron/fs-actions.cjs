'use strict';

/**
 * Filesystem actions exposed to the renderer: create the models junction and
 * resolve/validate paths that "open directory" may reveal. Keeping them here
 * (instead of inline in the IPC file) makes the containment rules testable.
 */
const fs = require('fs');
const path = require('path');

/**
 * Resolve `relativePath` inside `root`, returning null when the path escapes
 * the root (path.join does NOT prevent `..` traversal).
 */
function resolveInsideRoot(root, relativePath) {
    const resolvedRoot = path.resolve(root);
    const target = relativePath ? path.resolve(resolvedRoot, relativePath) : resolvedRoot;
    if (target !== resolvedRoot && !target.startsWith(resolvedRoot + path.sep)) return null;
    return target;
}

function samePath(a, b) {
    const left = path.resolve(a);
    const right = path.resolve(b);
    return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/**
 * Resolve an open-directory request. Relative paths stay confined to `root`;
 * absolute paths are accepted only when they exactly match one of the
 * main-process-resolved `allowedAbsolutePaths` (e.g. ComfyUI-Shared dirs).
 */
function resolveRequestedPath(root, relativePath, allowedAbsolutePaths = []) {
    const requested = typeof relativePath === 'string' ? relativePath.trim() : '';
    if (path.isAbsolute(requested)) {
        const resolved = path.resolve(requested);
        const allowed =
            Array.isArray(allowedAbsolutePaths) &&
            allowedAbsolutePaths.some((candidate) => samePath(candidate, resolved));
        return allowed ? resolved : null;
    }
    return resolveInsideRoot(root, requested);
}

/**
 * Point <comfyRoot>/ComfyUI/models at sourcePath with a Windows junction
 * (no admin required), replacing an existing symlink but refusing to replace a
 * real directory. `fsImpl` lets tests inject failures/observations.
 */
function createModelSymlink({ comfyRoot, sourcePath, fsImpl = fs }) {
    const comfyDir = path.join(comfyRoot, 'ComfyUI');
    const targetPath = path.join(comfyDir, 'models');

    if (!fsImpl.existsSync(sourcePath)) {
        return { success: false, message: 'settings.messages.sourceDirNotExist' };
    }

    try {
        // lstat (not existsSync) so a dangling junction/symlink whose target folder
        // was deleted is still detected and replaced instead of failing with EEXIST.
        let targetEntryExists = true;
        try {
            fsImpl.lstatSync(targetPath);
        } catch (statError) {
            if (statError && statError.code === 'ENOENT') targetEntryExists = false;
            else throw statError;
        }
        if (targetEntryExists) {
            const stats = fsImpl.lstatSync(targetPath);
            if (stats.isSymbolicLink()) {
                fsImpl.unlinkSync(targetPath);
            } else {
                return { success: false, message: 'settings.messages.targetDirExists' };
            }
        }

        // A junction needs no elevation, unlike mklink /D (which also used to
        // interpolate paths into a shell string).
        try {
            fsImpl.symlinkSync(sourcePath, targetPath, 'junction');
        } catch (_junctionError) {
            // Fall back to a real directory symlink (needs privilege); still no shell.
            fsImpl.symlinkSync(sourcePath, targetPath, 'dir');
        }
        if (!fsImpl.existsSync(targetPath)) {
            throw new Error('创建失败。请尝试以管理员身份运行启动器。');
        }
        return { success: true, message: 'settings.messages.symlinkCreated', targetPath };
    } catch (error) {
        const msg = error.message.includes('Command failed')
            ? '权限不足，请尝试以管理员身份运行或在弹出的窗口中允许更改'
            : error.message;
        return {
            success: false,
            message: 'settings.messages.symlinkCreateFailed',
            error: msg
        };
    }
}

/**
 * Reveal a directory inside `root` through shell.openPath. Rejects path
 * traversal and files (openPath on a file runs its default handler).
 * Returns { ok: true } or { ok: false, code, message }.
 */
async function openDirectory({ root, relativePath, allowedAbsolutePaths = [], shell, fsImpl = fs }) {
    const targetPath = resolveRequestedPath(root, relativePath, allowedAbsolutePaths);
    if (!targetPath) {
        return { ok: false, code: 'TRAVERSAL', message: `路径越界，拒绝打开: ${relativePath}` };
    }
    if (!fsImpl.existsSync(targetPath)) {
        return { ok: false, code: 'MISSING', message: `目录不存在: ${targetPath}` };
    }
    if (!fsImpl.statSync(targetPath).isDirectory()) {
        return { ok: false, code: 'NOT_DIRECTORY', message: `目标不是目录: ${targetPath}` };
    }
    // shell.openPath hands the path to the OS without a shell, so a directory
    // name containing quotes/$ cannot inject commands.
    const openError = await shell.openPath(targetPath);
    if (openError) {
        return { ok: false, code: 'OPEN_FAILED', message: `打开目录失败: ${openError}` };
    }
    return { ok: true, targetPath };
}

module.exports = { resolveInsideRoot, resolveRequestedPath, createModelSymlink, openDirectory };

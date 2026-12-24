'use strict';

/**
 * Custom hero banner (Astral-style background image). The picked file is
 * COPIED next to the launcher config so the original stays untouched and the
 * app keeps working if the user moves or deletes their file. The renderer
 * receives a data URL: dev runs over http:// and Chromium blocks file://
 * images there, a base64 payload works in both dev and packaged builds.
 */

const fs = require('fs');
const path = require('path');

const KINDS = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp'
};
const MAX_BYTES = 4 * 1024 * 1024; // 4MB on disk ≈ 5.3MB base64, plenty for a hero

function storedPath(launcherDir) {
    // only one custom banner exists at a time; the extension records its kind
    for (const ext of Object.keys(KINDS)) {
        const candidate = path.join(launcherDir, `custom-banner${ext}`);
        if (fs.existsSync(candidate)) return candidate;
    }
    return null;
}

function toDataUrl(file) {
    const buf = fs.readFileSync(file);
    const kind = KINDS[path.extname(file).toLowerCase()];
    return `data:${kind};base64,${buf.toString('base64')}`;
}

/** Read the stored custom banner, if any. */
function getCustom(launcherDir) {
    try {
        const file = storedPath(launcherDir);
        if (!file) return { ok: true, dataUrl: '' };
        return { ok: true, dataUrl: toDataUrl(file) };
    } catch (error) {
        return { ok: false, message: error.message, dataUrl: '' };
    }
}

function clearStored(launcherDir) {
    for (const ext of Object.keys(KINDS)) {
        try {
            fs.rmSync(path.join(launcherDir, `custom-banner${ext}`), { force: true });
        } catch (_e) {}
    }
}

/** Real file, whitelisted extension, size cap, image magic. Returns {ext} or {error}. */
function inspectFile(sourcePath) {
    const ext = path.extname(String(sourcePath)).toLowerCase();
    if (!KINDS[ext]) return { error: `不支持的图片格式：${ext || '(无扩展名)'}` };
    const stat = fs.statSync(sourcePath);
    if (!stat.isFile() || stat.size > MAX_BYTES) {
        return { error: stat && stat.size > MAX_BYTES ? '图片超过 4MB，请压缩后重试' : '文件不存在或不可读' };
    }
    const head = Buffer.alloc(12);
    const fd = fs.openSync(sourcePath, 'r');
    try {
        fs.readSync(fd, head, 0, 12, 0);
    } finally {
        fs.closeSync(fd);
    }
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const isJpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const isWebp =
        head.subarray(0, 4).toString('latin1') === 'RIFF' &&
        head.subarray(8, 12).toString('latin1') === 'WEBP';
    if (!isPng && !isJpg && !isWebp) return { error: '文件内容不是可识别的 PNG/JPEG/WEBP 图片' };
    return { ext };
}

/**
 * Read a picked file for the crop dialog WITHOUT installing it: the banner
 * only changes once the user confirms the crop. Same validation as setCustom.
 */
function readForCrop(sourcePath) {
    try {
        if (!sourcePath) return { ok: false, message: '文件不存在或不可读' };
        const r = inspectFile(sourcePath);
        if (r.error) return { ok: false, message: r.error };
        return { ok: true, dataUrl: toDataUrl(sourcePath) };
    } catch (error) {
        return { ok: false, message: error.message };
    }
}

/**
 * Install a renderer-cropped data URL (the crop dialog's canvas export) as the
 * custom banner. Data URLs are untrusted text, so the shape, the MIME whitelist
 * and the decoded size are all checked before anything touches the disk.
 */
function setCustomData(launcherDir, dataUrl) {
    try {
        clearStored(launcherDir);
        if (!dataUrl) return { ok: true, dataUrl: '' };

        const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl));
        if (!match) return { ok: false, message: '裁剪结果不是可识别的图片数据' };
        const buf = Buffer.from(match[2], 'base64');
        if (!buf.length || buf.length > MAX_BYTES) {
            return {
                ok: false,
                message: buf.length > MAX_BYTES ? '裁剪结果超过 4MB，请压缩后重试' : '裁剪结果为空'
            };
        }
        const ext = match[1] === 'jpeg' || match[1] === 'jpg' ? '.jpg' : `.${match[1]}`;
        fs.mkdirSync(launcherDir, { recursive: true });
        const dest = path.join(launcherDir, `custom-banner${ext}`);
        fs.writeFileSync(dest, buf);
        return { ok: true, dataUrl: toDataUrl(dest) };
    } catch (error) {
        return { ok: false, message: error.message };
    }
}

/**
 * Install sourcePath as the custom banner (null clears it).
 * Validated: real file, whitelisted extension, size cap, image magic.
 */
function setCustom(launcherDir, sourcePath) {
    try {
        clearStored(launcherDir);
        if (!sourcePath) return { ok: true, dataUrl: '' };

        const r = inspectFile(sourcePath);
        if (r.error) return { ok: false, message: r.error };

        fs.mkdirSync(launcherDir, { recursive: true });
        const dest = path.join(launcherDir, `custom-banner${r.ext}`);
        fs.copyFileSync(sourcePath, dest);
        return { ok: true, dataUrl: toDataUrl(dest) };
    } catch (error) {
        return { ok: false, message: error.message };
    }
}

module.exports = { getCustom, setCustom, setCustomData, readForCrop, MAX_BYTES, KINDS };

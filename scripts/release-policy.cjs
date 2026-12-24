'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function git(args) {
    return execFileSync('git', ['-c', `safe.directory=${root.replaceAll('\\', '/')}`, ...args], {
        cwd: root,
        encoding: 'utf8',
        windowsHide: true
    });
}
function sourceSnapshot() {
    const files = [
        ...new Set(
            git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)
        )
    ].sort();
    const hash = crypto.createHash('sha256');
    for (const name of files) {
        // Files deleted from the working tree are still listed by --cached; they
        // contribute their deletion, not content, to the snapshot.
        const full = path.join(root, name);
        hash.update(name).update('\0');
        if (fs.existsSync(full)) hash.update(fs.readFileSync(full));
        hash.update('\0');
    }
    return hash.digest('hex');
}
// 版本号只要求是数字三元组；允许低于已有 tag / GitHub Release 的版本
// （例如重新定基线后打包 1.0.0），此时仅告警，不再阻断打包或发布。
function checkReleaseVersion(version, tags) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Use a numeric major.minor.patch release version');
    const numbers = (value) => value.replace(/^v/, '').split('.').map(Number);
    const candidate = numbers(version);
    for (const tag of tags) {
        if (!/^v\d+\.\d+\.\d+$/.test(tag)) continue;
        const previous = numbers(tag);
        let comparison = 0;
        for (let i = 0; i < 3; i++) {
            if (candidate[i] !== previous[i]) {
                comparison = candidate[i] > previous[i] ? 1 : -1;
                break;
            }
        }
        if (comparison <= 0) {
            console.warn(`[release] 版本 ${version} 不高于已有标签 ${tag}；按当前策略允许继续`);
        }
    }
}
module.exports = { git, sourceSnapshot, checkReleaseVersion };

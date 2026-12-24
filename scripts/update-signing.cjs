'use strict';

/**
 * Release-side Ed25519 signing helpers for launcher self-update. This is a DEV /
 * CI tool — it is under scripts/ and never bundled into the app (build-release
 * only packs electron/, services/, components sources, etc.). The runtime only
 * carries the PUBLIC keys (electron/update-signature.cjs); the private key lives
 * OUTSIDE the repository and is never committed.
 *
 * Private key location (first match wins):
 *   1. WOSAI_SIGNING_KEY (absolute path to a PKCS#8 PEM)
 *   2. %LOCALAPPDATA%\wosai-launcher\signing\update-signing-<role>.key
 *      (…\signing\test\… for the TEST pair)
 * The resolved path must be outside the repo root — a key sitting next to the
 * source it signs is not a key, it is a leaked key.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');

/** Deterministic JSON so a manifest always signs to the same bytes. */
function canonicalJson(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    const keys = Object.keys(value).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

/** Canonical manifest bytes; the signature covers exactly these bytes. */
function buildUpdateManifest(manifest) {
    const body = {
        kind: 'wosai-update-manifest',
        version: String(manifest.version || ''),
        tag: String(manifest.tag || ''),
        date: String(manifest.date || ''),
        createdAt: new Date().toISOString(),
        assets: (manifest.assets || [])
            .map((a) => ({
                name: String(a.name),
                sha256: String(a.sha256).toLowerCase(),
                size: Number(a.size) || 0
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
    };
    return Buffer.from(canonicalJson(body), 'utf8');
}

function signingDir(_which = 'primary') {
    const base =
        process.env.WOSAI_SIGNING_KEY_DIR ||
        path.join(
            process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
            'wosai-launcher',
            'signing'
        );
    // WOSAI_SIGNING_SET=test points at the test subdir; default is the production
    // signing dir. The "which" argument selects the key slot (primary/backup FILE),
    // never the directory.
    return process.env.WOSAI_SIGNING_SET === 'test' ? path.join(base, 'test') : base;
}

function resolveKeyPath(which = 'primary') {
    if (process.env.WOSAI_SIGNING_KEY) return path.resolve(process.env.WOSAI_SIGNING_KEY);
    return path.join(signingDir(), `update-signing-${which}.key`);
}

/** Reject a private key that sits inside the repo directory tree. */
function assertOutsideRepo(keyPath) {
    const abs = path.resolve(keyPath);
    const rel = path.relative(root, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        throw new Error('签名私钥必须存放在仓库目录之外；当前解析到仓库内路径 ' + abs);
    }
    return abs;
}

function loadPrivateKey(which = 'primary') {
    const file = assertOutsideRepo(resolveKeyPath(which));
    if (!fs.existsSync(file))
        throw new Error(
            `找不到签名私钥: ${file}（设置 WOSAI_SIGNING_KEY，或把密钥放到仓库外的签名目录并设 WOSAI_SIGNING_SET=test）`
        );
    const pem = fs.readFileSync(file, 'utf8');
    return { key: crypto.createPrivateKey(pem), file };
}

function publicKeyB64(privateKeyObject) {
    const pub = crypto.createPublicKey(privateKeyObject);
    return pub.export({ format: 'der', type: 'spki' }).toString('base64');
}

function signManifestBytes(bytes, privateKeyObject) {
    return crypto.sign(null, bytes, privateKeyObject).toString('base64');
}

/** Generate a keypair into the signing dir; returns the embeddable public key. */
function createKeypair(which = 'primary', test = false) {
    const base = signingDir(which).replace(/[\\/]test$/, '');
    const dir = test ? path.join(base, 'test') : base;
    fs.mkdirSync(dir, { recursive: true });
    try {
        fs.chmodSync(dir, 0o700);
    } catch (_e) {
        /* POSIX only */
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const file = path.join(dir, `update-signing-${which}.key`);
    fs.writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
        encoding: 'utf8',
        mode: 0o600
    });
    return {
        which,
        file,
        publicB64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    };
}

module.exports = {
    root,
    canonicalJson,
    buildUpdateManifest,
    signingDir,
    resolveKeyPath,
    assertOutsideRepo,
    loadPrivateKey,
    publicKeyB64,
    signManifestBytes,
    createKeypair
};

if (require.main === module) {
    const [cmd, which = 'primary', flag] = process.argv.slice(2);
    try {
        if (cmd === 'gen') {
            const r = createKeypair(which, flag === '--test');
            console.log('priv_file=' + r.file);
            console.log('public_b64=' + r.publicB64); // embed this in electron/update-signature.cjs
        } else if (cmd === 'pubkey') {
            console.log(publicKeyB64(loadPrivateKey(which).key));
        } else {
            console.log(
                'Usage: node scripts/update-signing.cjs gen [primary|backup] [--test] | pubkey [primary|backup]'
            );
        }
    } catch (error) {
        console.error(error.message.split('\n')[0]);
        process.exitCode = 1;
    }
}

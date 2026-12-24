'use strict';

/**
 * Requirements health: parse custom-node requirements.txt files and compare
 * them with installed distribution names (name-based only; version
 * constraints are reported but not resolved).
 */
const path = require('path');
const fs = require('fs');

const SKIP_REQUIREMENT =
    /^(-r|--requirement|-c|--constraint|-e|--editable|--index-url|--extra-index-url|--find-links|--trusted-host|--no-binary|--only-binary)\b/i;

function normalizePackageName(name) {
    return String(name || '')
        .trim()
        .toLowerCase()
        .replace(/[-_.]+/g, '-');
}

/** Turn a requirements.txt into `{ name, spec }` pairs; direct URLs and options are skipped. */
function parseRequirements(text) {
    const entries = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
        let line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        if (SKIP_REQUIREMENT.test(line)) continue;
        line = line.split(' #')[0].split('\t#')[0].trim();
        if (!line) continue;

        // `name @ https://…` keeps the name, drops the URL (pip needs the URL, we only compare).
        if (line.includes(' @ ')) {
            const name = line.split(' @ ')[0].trim();
            if (name) entries.push({ name, spec: '' });
            continue;
        }
        if (line.includes('://')) continue;

        // Environment markers are irrelevant for "is it installed".
        line = line.split(';')[0].trim();
        const match = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?(.*)$/);
        if (!match) continue;
        const name = match[1];
        const spec = `${name}${match[3] || ''}`.trim();
        entries.push({ name, spec });
    }
    return entries;
}

function createRequirementsService({ nodesDir, trashDirName, disabledSuffix }) {
    async function checkRequirements({ comfyRoot, installedNames = [] }) {
        const root = nodesDir(comfyRoot);
        if (!fs.existsSync(root)) return { ok: false, code: 'NO_CUSTOM_NODES_DIR', nodes: [] };

        const installed = new Set((installedNames || []).map(normalizePackageName));
        const entries = (await fs.promises.readdir(root, { withFileTypes: true })).filter(
            (entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== trashDirName
        );

        const nodes = [];
        for (const entry of entries) {
            const requirements = path.join(root, entry.name, 'requirements.txt');
            if (!fs.existsSync(requirements)) continue;
            let text = '';
            try {
                text = await fs.promises.readFile(requirements, 'utf8');
            } catch (_error) {
                continue;
            }
            const required = parseRequirements(text);
            if (!required.length) continue;

            const missing = [];
            const seen = new Set();
            for (const item of required) {
                const key = normalizePackageName(item.name);
                if (!key || seen.has(key) || installed.has(key)) continue;
                seen.add(key);
                missing.push(item);
            }
            if (missing.length) {
                const name = entry.name.endsWith(disabledSuffix)
                    ? entry.name.slice(0, -disabledSuffix.length)
                    : entry.name;
                nodes.push({ name, dirName: entry.name, required: required.length, missing });
            }
        }

        nodes.sort((a, b) => b.missing.length - a.missing.length || a.name.localeCompare(b.name));
        const unique = new Map();
        for (const node of nodes) {
            for (const item of node.missing)
                unique.set(normalizePackageName(item.name), item.spec || item.name);
        }
        return {
            ok: true,
            nodes,
            checked: entries.length,
            missingNodes: nodes.length,
            uniqueSpecs: [...unique.values()]
        };
    }

    return { checkRequirements, parseRequirements, normalizePackageName };
}

module.exports = { parseRequirements, normalizePackageName, createRequirementsService };

/**
 * Regenerates i18n/zh-TW.json from i18n/zh.json.
 *
 * The Taiwanese locale is a conversion, not a hand translation: t/zh-TW always
 * tracks the simplified copy, so terminology cannot drift between the two and
 * new strings only need to be written once.
 *
 *   node scripts/build-zh-tw.cjs
 */
const fs = require('fs');
const path = require('path');
const OpenCC = require('opencc-js');

const root = path.join(__dirname, '..');
const source = JSON.parse(fs.readFileSync(path.join(root, 'i18n/zh.json'), 'utf8'));

// to: 'twp' = Traditional, Taiwanese standard, with Taiwan idioms (資訊, 網路…).
const convert = OpenCC.Converter({ from: 'cn', to: 'twp' });

// The phrase table also localises place names, and 万象 is Vientiane (永珍) in
// Taiwan — our product is not a city, so brand words are restored afterwards.
const PROTECTED = [['永珍', '萬象']];

const localize = (text) => PROTECTED.reduce((out, [from, to]) => out.split(from).join(to), convert(text));

const walk = (value) => {
  if (typeof value === 'string') return localize(value);
  if (Array.isArray(value)) return value.map(walk);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = walk(v);
    return out;
  }
  return value;
};

fs.writeFileSync(
  path.join(root, 'i18n/zh-TW.json'),
  JSON.stringify(walk(source), null, 2) + '\n'
);
console.log('wrote i18n/zh-TW.json');
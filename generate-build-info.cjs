// generate-build-info.cjs - write the version and build time into build-info.json
const fs = require('fs');
const path = require('path');

// Read package.json
const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf-8'));

// The build date is shown in the interface, so it must not carry the locale of
// whoever ran the build. Format the parts directly instead.
const now = new Date();
const pad = value => String(value).padStart(2, '0');
const taipei = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);

// Generate build info
const buildInfo = {
    version: packageJson.version,
    buildDate: `${taipei.getFullYear()}-${pad(taipei.getMonth() + 1)}-${pad(taipei.getDate())} ${pad(taipei.getHours())}:${pad(taipei.getMinutes())}:${pad(taipei.getSeconds())}`,
    buildTimestamp: Date.now()
};

// Write to build-info.json
fs.writeFileSync(
    path.join(__dirname, 'build-info.json'),
    JSON.stringify(buildInfo, null, 2) + '\n',
    'utf8'
);

console.log(`[build-info] ${buildInfo.version} ${buildInfo.buildDate}`);

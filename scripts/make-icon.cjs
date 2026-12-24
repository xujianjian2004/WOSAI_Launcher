'use strict';

/**
 * Build public/icon.ico from public/logo.svg.
 *
 * Windows needs a multi-size icon (16px in the taskbar up to 256px in the
 * Explorer preview). Each size is rendered from the vector with sharp, then
 * packed as PNG-compressed ICO entries, which Windows has supported since
 * Vista.
 */

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'public', 'logo.svg');
const target = path.join(root, 'public', 'icon.ico');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

async function renderPng(svg, size) {
    // 256 is the SVG's own canvas; oversample smaller sizes so curves stay smooth.
    const density = Math.max(72, Math.ceil((size / 256) * 288));
    return sharp(svg, { density })
        .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png({ compressionLevel: 9 })
        .toBuffer();
}

function buildIco(images) {
    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0); // reserved
    header.writeUInt16LE(1, 2); // 1 = icon
    header.writeUInt16LE(images.length, 4);

    const directory = Buffer.alloc(16 * images.length);
    let offset = header.length + directory.length;

    images.forEach((image, index) => {
        const entry = index * 16;
        // 256 is stored as 0 in the directory entry.
        directory.writeUInt8(image.size >= 256 ? 0 : image.size, entry + 0);
        directory.writeUInt8(image.size >= 256 ? 0 : image.size, entry + 1);
        directory.writeUInt8(0, entry + 2); // palette size
        directory.writeUInt8(0, entry + 3); // reserved
        directory.writeUInt16LE(1, entry + 4); // colour planes
        directory.writeUInt16LE(32, entry + 6); // bits per pixel
        directory.writeUInt32LE(image.data.length, entry + 8);
        directory.writeUInt32LE(offset, entry + 12);
        offset += image.data.length;
    });

    return Buffer.concat([header, directory, ...images.map((image) => image.data)]);
}

async function main() {
    if (!fs.existsSync(source)) throw new Error(`Missing icon source: ${source}`);
    const svg = fs.readFileSync(source);

    const images = [];
    for (const size of SIZES) {
        images.push({ size, data: await renderPng(svg, size) });
    }

    const ico = buildIco(images);
    fs.writeFileSync(target, ico);

    // Keep a 512px PNG next to it for any surface that wants a raster logo.
    await sharp(svg, { density: 576 })
        .resize(512, 512)
        .png()
        .toFile(path.join(root, 'public', 'logo.png'));

    console.log(`[icon] ${path.relative(root, target)} ${ico.length} bytes from ${SIZES.join('/')}px`);
}

main().catch((error) => {
    console.error('[icon]', error.message);
    process.exit(1);
});

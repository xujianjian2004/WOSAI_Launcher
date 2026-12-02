const sharp = require('sharp');
const fs = require('fs');

// Theme banners are hue-shifted from the approved hero so the composition, the
// crop anchor and the astronaut position stay exactly where they were tuned.
// Each variant matches the hue of its theme's page colour; 优雅白 stays close to
// the original warm frame because its scrim is light, not dark.
const SOURCE = 'public/banner.png';
const OUT_DIR = 'public/banners';

const variants = [
  { id: 'elegantWhite', hue: 20, saturation: 0.18, brightness: 1.1 },
  { id: 'matcha', hue: 108, saturation: 0.7, brightness: 0.98 },
  { id: 'sky', hue: 210, saturation: 0.95, brightness: 1.0 },
  { id: 'plum', hue: 330, saturation: 0.55, brightness: 0.84 },
  { id: 'gold', hue: 12, saturation: 1.0, brightness: 1.0 },
  { id: 'sunset', hue: -12, saturation: 1.28, brightness: 1.04 }
];

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const variant of variants) {
    const buffer = await sharp(SOURCE)
      .modulate({ hue: variant.hue, saturation: variant.saturation, brightness: variant.brightness })
      .webp({ quality: 88 })
      .toBuffer();
    const file = `${OUT_DIR}/${variant.id}.webp`;
    fs.writeFileSync(file, buffer);
    const meta = await sharp(buffer).metadata();
    console.log(file, meta.width + 'x' + meta.height, (buffer.length / 1024).toFixed(0) + 'KB');
  }
})();
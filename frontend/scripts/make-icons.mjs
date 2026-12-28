// Renders scripts/icon.svg to the PNG app icons. Run from frontend/ after
// changing the SVG: node scripts/make-icons.mjs
// Uses sharp, which Next.js already installs for image optimisation.
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const targets = [
  ["public/icon-192.png", 192],
  ["public/icon-512.png", 512],
  ["app/apple-icon.png", 180], // Next.js adds <link rel="apple-touch-icon"> for this file
];

for (const [file, size] of targets) {
  await sharp("scripts/icon.svg").resize(size, size).png().toFile(file);
  console.log(`wrote ${file} (${size}x${size})`);
}

// The iPhone app (docs/ios-app.md): its icon, which Apple refuses with an alpha channel, and the
// logo alone for the start screen, in the ink of the light and of the dark theme.
const assets = "ios/App/App/Assets.xcassets";
await sharp("scripts/icon.svg", { density: 300 }).resize(1024, 1024).removeAlpha().png().toFile(`${assets}/AppIcon.appiconset/icon-1024.png`);
const logo = (await readFile("scripts/icon.svg", "utf8")).replace(/<rect[^>]*>/, "").replace('viewBox="0 0 512 512"', 'viewBox="80 80 352 352"');
for (const [name, ink] of [["light", "#1f2633"], ["dark", "#eef2f8"]]) {
  for (const scale of [1, 2, 3]) {
    const drawing = Buffer.from(logo.replaceAll("#eef2f8", ink));
    await sharp(drawing, { density: 300 }).resize(96 * scale, 96 * scale).png().toFile(`${assets}/Start.imageset/start-${name}@${scale}x.png`);
  }
}
console.log("wrote the iPhone app's icon and start screen");

// The favicon: one 48 px PNG inside an .ico, which every browser reads.
const png = await sharp("scripts/icon.svg").resize(48, 48).png().toBuffer();
const head = Buffer.alloc(22);
head.writeUInt16LE(1, 2); // an icon
head.writeUInt16LE(1, 4); // with one picture
head.set([48, 48], 6);
head.writeUInt16LE(1, 10);
head.writeUInt16LE(32, 12);
head.writeUInt32LE(png.length, 14);
head.writeUInt32LE(22, 18);
await writeFile("app/favicon.ico", Buffer.concat([head, png]));
console.log("wrote app/favicon.ico (48x48)");

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = new URL("../../../", import.meta.url);
const path = (name: string) => fileURLToPath(new URL(name, root));
const source = path("packages/ui-tokens/assets/app-icons/default.png");

const square = await sharp(source).resize(1024, 1024).png().toBuffer();

const mask = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" rx="224" fill="white"/></svg>',
);
const subtleRim = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect x="4" y="4" width="1016" height="1016" rx="220" fill="none" stroke="rgba(15,23,42,0.12)" stroke-width="8"/></svg>',
);

async function roundedCorners(input: Buffer) {
  return sharp(input)
    .composite([
      { input: subtleRim, blend: "over" },
      { input: mask, blend: "dest-in" },
    ])
    .png()
    .toBuffer();
}

// Pre-Tahoe macOS Dock plate (1024px canvas, 824px rounded plate inset by 100px with soft drop shadow & subtle rim).
const MAC_SIZE = 1024;
const MAC_PLATE = 824;
const MAC_INSET = (MAC_SIZE - MAC_PLATE) / 2;
const macMask = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${MAC_PLATE}" height="${MAC_PLATE}"><rect width="${MAC_PLATE}" height="${MAC_PLATE}" rx="184" fill="white"/></svg>`,
);
const macRim = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${MAC_PLATE}" height="${MAC_PLATE}"><rect x="2" y="2" width="${MAC_PLATE - 4}" height="${MAC_PLATE - 4}" rx="182" fill="none" stroke="rgba(15,23,42,0.10)" stroke-width="4"/></svg>`,
);
const macShadow = await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${MAC_SIZE}" height="${MAC_SIZE}"><rect x="${MAC_INSET}" y="${MAC_INSET + 12}" width="${MAC_PLATE}" height="${MAC_PLATE}" rx="184" fill="black" fill-opacity="0.34"/></svg>`,
  ),
)
  .blur(16)
  .png()
  .toBuffer();

async function macOsIcon(input: Buffer) {
  const plate = await sharp(input)
    .resize(MAC_PLATE, MAC_PLATE)
    .composite([
      { input: macRim, blend: "over" },
      { input: macMask, blend: "dest-in" },
    ])
    .png()
    .toBuffer();
  return sharp(macShadow)
    .composite([{ input: plate, top: MAC_INSET, left: MAC_INSET }])
    .png()
    .toBuffer();
}

const rounded = await roundedCorners(square);
const macIcon1024 = await macOsIcon(square);

async function png(input: Buffer, name: string, size: number) {
  await sharp(input).resize(size, size).png().toFile(path(name));
}

// PNG frames in ICO are supported by modern Windows and browser favicon loaders.
async function ico(input: Buffer, name: string, sizes: number[]) {
  const frames = await Promise.all(sizes.map((size) => sharp(input).resize(size).png().toBuffer()));
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach((frame, index) => {
    const entry = 6 + index * 16;
    const size = sizes[index] ?? 0;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(frame.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  });
  await writeFile(path(name), Buffer.concat([header, ...frames]));
}

for (const app of ["web", "www"]) {
  const publicDir = `apps/${app}/public`;
  if (!existsSync(path(publicDir))) continue;
  await png(rounded, `${publicDir}/favicon-16x16.png`, 16);
  await png(rounded, `${publicDir}/favicon-32x32.png`, 32);
  await png(rounded, `${publicDir}/favicon.png`, 128);
  await png(square, `${publicDir}/apple-touch-icon.png`, 180);
  await png(square, `${publicDir}/icon-192.png`, 192);
  await png(square, `${publicDir}/icon-512.png`, 512);
  await ico(rounded, `${publicDir}/favicon.ico`, [16, 32, 48]);
}

if (existsSync(path("apps/desktop/assets"))) {
  await png(square, "apps/desktop/assets/icon.png", 1024);
  await png(macIcon1024, "apps/desktop/assets/icon-macos.png", 1024);
  await ico(rounded, "apps/desktop/assets/icon.ico", [16, 32, 48, 64, 128, 256]);
  if (process.platform === "darwin") {
    const tmp = await mkdtemp(nodePath.join(tmpdir(), "odb-icns-"));
    try {
      const iconset = nodePath.join(tmp, "icon.iconset");
      await mkdir(iconset, { recursive: true });
      const entries: ReadonlyArray<readonly [string, number]> = [
        ["icon_16x16.png", 16],
        ["icon_16x16@2x.png", 32],
        ["icon_32x32.png", 32],
        ["icon_32x32@2x.png", 64],
        ["icon_128x128.png", 128],
        ["icon_128x128@2x.png", 256],
        ["icon_256x256.png", 256],
        ["icon_256x256@2x.png", 512],
        ["icon_512x512.png", 512],
        ["icon_512x512@2x.png", 1024],
      ];
      await Promise.all(
        entries.map(([file, size]) =>
          sharp(macIcon1024).resize(size, size).png().toFile(nodePath.join(iconset, file)),
        ),
      );
      execFileSync("iconutil", ["-c", "icns", iconset, "-o", path("apps/desktop/assets/icon.icns")]);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
}

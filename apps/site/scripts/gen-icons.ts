// Generates public icons and the placeholder share image from the design assets.
// Raster masters today; swap the source when vector masters arrive (Q6).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const siteDir = join(import.meta.dir, "..");
const repoDir = join(siteDir, "..", "..");
const markWhite = join(repoDir, "yant-landing", "assets", "yant-mark-white.png");
const publicDir = join(siteDir, "public");
const NAVY = { r: 11, g: 27, b: 58, alpha: 1 };

async function tile(size: number, markScale = 0.66): Promise<Buffer> {
  const markH = Math.round(size * markScale);
  const markW = Math.round((markH * 496) / 512);
  const mark = await sharp(markWhite)
    .resize(markW, markH, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: NAVY } })
    .composite([{ input: mark, gravity: "center" }])
    .png()
    .toBuffer();
}

function ico(pngs: { size: number; data: Buffer }[]): Buffer {
  const count = pngs.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const entries: Buffer[] = [];
  let offset = 6 + 16 * count;
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

mkdirSync(join(publicDir, "og"), { recursive: true });

const i192 = await tile(192);
const i512 = await tile(512);
await Bun.write(join(publicDir, "icon-192.png"), i192);
await Bun.write(join(publicDir, "icon-512.png"), i512);
await Bun.write(join(publicDir, "icon-maskable-512.png"), await tile(512, 0.62));
await Bun.write(join(publicDir, "apple-touch-icon.png"), await tile(180));
const icoBuf = ico([
  { size: 16, data: await tile(16) },
  { size: 32, data: await tile(32) },
  { size: 48, data: await tile(48) },
]);
await Bun.write(join(publicDir, "favicon.ico"), icoBuf);

// Placeholder share image (DRAFT, OPEN Q21): flat navy, 1200x630, no copy baked in.
const share = await sharp({ create: { width: 1200, height: 630, channels: 3, background: NAVY } })
  .png()
  .toBuffer();
await Bun.write(join(publicDir, "og", "yant-share-1200x630.png"), share);

console.log("wrote icons and placeholder share image");

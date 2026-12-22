// Generates the PWA icons (no dependencies): fiery orange background, white ring with a check.
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

function crc32(buf) {
  let c, crc = ~0;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, scale) {
  const bg = [0xf9, 0x4a, 0x0c], fg = [255, 255, 255];
  const raw = Buffer.alloc(size * (size * 3 + 1));
  const c = size / 2, R = size * 0.30 * scale, w = size * 0.035 * scale;
  const seg = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c);
      const ring = Math.abs(d - R) < w;
      const k = size * scale;
      const check = Math.min(
        seg(x, y, c - 0.13 * k, c + 0.0 * k, c - 0.03 * k, c + 0.11 * k),
        seg(x, y, c - 0.03 * k, c + 0.11 * k, c + 0.15 * k, c - 0.10 * k)) < w * 1.1;
      const px = ring || check ? fg : bg;
      raw.set(px, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
writeFileSync("public/icon-192.png", png(192, 1));
writeFileSync("public/icon-512.png", png(512, 1));
writeFileSync("public/icon-maskable-512.png", png(512, 0.75)); // extra padding for the maskable safe zone
writeFileSync("public/apple-touch-icon.png", png(180, 1));

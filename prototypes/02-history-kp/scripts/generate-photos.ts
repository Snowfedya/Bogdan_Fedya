import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { NOMENCLATURE } from "../../shared/src/demo-data.ts";

const WIDTH = 160;
const HEIGHT = 160;
const OUT_DIR = fileURLToPath(new URL("../assets/photos/", import.meta.url));

const PALETTES: Record<string, [number, number, number]> = {
  "tb-090": [214, 74, 58],
  "tb-110": [190, 55, 45],
  "ld-01": [64, 145, 190],
  "kb-01": [120, 110, 95],
  "kb-02": [90, 100, 115],
  "em-01": [54, 140, 100],
  "vsh-01": [150, 105, 70],
  "kp-01": [125, 85, 175],
  "pd-01": [70, 125, 180],
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function makePng(pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const stride = WIDTH * 3 + 1;
  const raw = Buffer.alloc(stride * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0;
    for (let x = 0; x < WIDTH; x += 1) {
      const [r, g, b] = pixel(x, y);
      const offset = rowOffset + 1 + x * 3;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 2;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  for (const item of NOMENCLATURE) {
    const base = PALETTES[item.photo.replace(/\.png$/, "")] ?? [100, 110, 120];
    const png = makePng((x, y) => {
      const border = x < 6 || y < 6 || x >= WIDTH - 6 || y >= HEIGHT - 6;
      if (border) return [clampByte(base[0] * 0.55), clampByte(base[1] * 0.55), clampByte(base[2] * 0.55)];
      const dx = x - WIDTH / 2;
      const dy = y - HEIGHT / 2;
      const insideShape = dx * dx + dy * dy < 46 * 46;
      const stripe = (x + y) % 24 < 6;
      const shade = stripe ? 0.82 : 1;
      if (insideShape) {
        return [clampByte(base[0] * 1.25 * shade), clampByte(base[1] * 1.25 * shade), clampByte(base[2] * 1.25 * shade)];
      }
      return [clampByte(246 - (x + y) * 0.05), clampByte(247 - (x + y) * 0.05), clampByte(248 - (x + y) * 0.05)];
    });
    await writeFile(path.join(OUT_DIR, item.photo), png);
  }
  console.log(`Сгенерировано фото: ${NOMENCLATURE.length} -> ${OUT_DIR}`);
}

await main();

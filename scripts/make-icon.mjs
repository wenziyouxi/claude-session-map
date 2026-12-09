import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(__dirname, '..', 'icon.ico');

const W = 32;
const H = 32;
const px = Buffer.alloc(W * H * 4);

function set(x, y, r, g, b, a = 255) {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = ((H - 1 - y) * W + x) * 4; // bottom-up for ICO/BMP
  px[i] = b;
  px[i + 1] = g;
  px[i + 2] = r;
  px[i + 3] = a;
}

function insideRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// 背景：深色圆角方块
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (insideRoundRect(x, y, 1, 1, 30, 30, 7)) set(x, y, 28, 36, 48);
    else set(x, y, 0, 0, 0, 0);
  }
}

// 文件夹：标签 + 主体
for (let y = 9; y < 13; y++) {
  for (let x = 7; x < 16; x++) set(x, y, 245, 158, 11);
}
for (let y = 12; y < 24; y++) {
  for (let x = 7; x < 26; x++) set(x, y, 245, 158, 11);
}
// 文件夹高光
for (let y = 13; y < 15; y++) {
  for (let x = 8; x < 25; x++) set(x, y, 251, 191, 36);
}

// 右下角绿色状态点
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const dx = x - 23;
    const dy = y - 22;
    if (dx * dx + dy * dy <= 16) set(x, y, 34, 197, 94);
    if (dx * dx + dy * dy <= 9) set(x, y, 74, 222, 128);
  }
}

const maskBytes = (W * H) / 8;
const imageSize = 40 + W * H * 4 + maskBytes;

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);

const entry = Buffer.alloc(16);
entry[0] = W;
entry[1] = H;
entry[2] = 0;
entry[3] = 0;
entry.writeUInt16LE(1, 4);
entry.writeUInt16LE(32, 6);
entry.writeUInt32LE(imageSize, 8);
entry.writeUInt32LE(22, 12);

const bih = Buffer.alloc(40);
bih.writeUInt32LE(40, 0);
bih.writeInt32LE(W, 4);
bih.writeInt32LE(H * 2, 8);
bih.writeUInt16LE(1, 12);
bih.writeUInt16LE(32, 14);
bih.writeUInt32LE(0, 16);
bih.writeUInt32LE(W * H * 4, 20);
bih.writeInt32LE(0, 24);
bih.writeInt32LE(0, 28);
bih.writeUInt32LE(0, 32);
bih.writeUInt32LE(0, 36);

const andMask = Buffer.alloc(maskBytes, 0);

fs.writeFileSync(out, Buffer.concat([header, entry, bih, px, andMask]));
console.log('已生成图标：' + out);

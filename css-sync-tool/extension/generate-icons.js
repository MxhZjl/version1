/**
 * 生成简单的CSS Sync Tool图标
 * 运行: node generate-icons.js
 */
const fs = require('fs');
const path = require('path');

// 简单的PNG生成器 (无依赖)
function createPNG(size, color) {
  // PNG文件结构
  const width = size;
  const height = size;

  // 创建RGBA像素数据
  const pixels = [];
  const centerX = size / 2;
  const centerY = size / 2;
  const radius = size * 0.4;
  const innerRadius = size * 0.25;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - centerX;
      const dy = y - centerY;
      const dist = Math.sqrt(dx * dx + dy * dy);

      // 绘制圆环 (CSS符号)
      if (dist <= radius && dist >= innerRadius) {
        // 蓝色: #3b82f6
        pixels.push(59, 130, 246, 255);
      }
      // 绘制内部小圆点
      else if (dist < size * 0.1) {
        pixels.push(59, 130, 246, 255);
      }
      // 透明背景
      else {
        pixels.push(0, 0, 0, 0);
      }
    }
  }

  return createPNGBuffer(width, height, pixels);
}

function createPNGBuffer(width, height, pixels) {
  // PNG签名
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR chunk
  const ihdr = createIHDR(width, height);

  // IDAT chunk (图像数据)
  const idat = createIDAT(width, height, pixels);

  // IEND chunk
  const iend = createIEND();

  return Buffer.concat([signature, ihdr, idat, iend]);
}

function createIHDR(width, height) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8;  // bit depth
  data[9] = 6;  // color type (RGBA)
  data[10] = 0; // compression
  data[11] = 0; // filter
  data[12] = 0; // interlace

  return createChunk('IHDR', data);
}

function createIDAT(width, height, pixels) {
  const zlib = require('zlib');

  // 添加滤波器字节 (每行开头添加0)
  const rawData = [];
  for (let y = 0; y < height; y++) {
    rawData.push(0); // 滤波器类型: None
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      rawData.push(pixels[idx], pixels[idx + 1], pixels[idx + 2], pixels[idx + 3]);
    }
  }

  const compressed = zlib.deflateSync(Buffer.from(rawData));
  return createChunk('IDAT', compressed);
}

function createIEND() {
  return createChunk('IEND', Buffer.alloc(0));
}

function createChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const typeBuffer = Buffer.from(type);
  const crcData = Buffer.concat([typeBuffer, data]);
  const crc = crc32(crcData);

  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc >>> 0, 0);

  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

// CRC32计算
function crc32(data) {
  let crc = 0xffffffff;
  const table = getCRC32Table();

  for (let i = 0; i < data.length; i++) {
    crc = table[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }

  return crc ^ 0xffffffff;
}

let crcTable = null;
function getCRC32Table() {
  if (crcTable) return crcTable;

  crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[i] = c;
  }
  return crcTable;
}

// 生成图标
const sizes = [16, 48, 128];
const iconsDir = path.join(__dirname, 'icons');

// 确保目录存在
if (!fs.existsSync(iconsDir)) {
  fs.mkdirSync(iconsDir);
}

sizes.forEach(size => {
  const png = createPNG(size);
  const filePath = path.join(iconsDir, `icon${size}.png`);
  fs.writeFileSync(filePath, png);
  console.log(`Created: ${filePath}`);
});

console.log('\nIcons generated successfully!');

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/**
 * Generates the official MY WORK Windows/Web icon suite from build/logo-source.*
 * using `sharp` and a pure Node.js multi-size Windows ICONDIR (.ico) packer.
 *
 * Priority source lookup:
 *   build/logo-source.png -> build/logo-source.jpg -> build/logo-source.jpeg -> build/logo-source.webp
 *
 * Outputs:
 *   - build/icon.png       (512x512 RGBA squircle)
 *   - build/tray-icon.png  (64x64 RGBA squircle for Windows System Tray)
 *   - public/logo.png      (256x256 RGBA squircle for React Header/Sidebar)
 *   - build/icon.ico       (7 sizes: 16, 24, 32, 48, 64, 128, 256 PNG-in-ICO)
 *   - public/favicon.ico   (7 sizes: 16, 24, 32, 48, 64, 128, 256 PNG-in-ICO)
 *
 * Never overwrites build/icon.ico with the legacy default "MW" icon when a logo-source file exists.
 */

const ROOT = process.cwd();
const BUILD_DIR = path.join(ROOT, 'build');
const PUBLIC_DIR = path.join(ROOT, 'public');

const SOURCE_CANDIDATES = [
  'build/logo-source.png',
  'build/logo-source.jpg',
  'build/logo-source.jpeg',
  'build/logo-source.webp',
];

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const MASTER_SIZE = 512;
const PADDING_RATIO = 0.04; // 4% clean inner margin
const SQUIRCLE_RADIUS_RATIO = 0.18; // ~18% rounded corners for Light/Dark taskbar legibility

const OUT_ICON_PNG = path.join(BUILD_DIR, 'icon.png');
const OUT_TRAY_PNG = path.join(BUILD_DIR, 'tray-icon.png');
const OUT_PUBLIC_LOGO = path.join(PUBLIC_DIR, 'logo.png');
const OUT_ICON_ICO = path.join(BUILD_DIR, 'icon.ico');
const OUT_FAVICON_ICO = path.join(PUBLIC_DIR, 'favicon.ico');
const LEGACY_GENERATOR = path.join(ROOT, 'scripts', 'generate-icon.mjs');

function findLogoSource() {
  for (const rel of SOURCE_CANDIDATES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).size > 0) {
      return { rel, abs };
    }
  }
  return null;
}

/**
 * Pure Node.js Windows ICO binary packer (ICONDIR + ICONDIRENTRY + embedded PNG payloads).
 * @param {Array<{ size: number; buffer: Buffer }>} entries
 * @returns {Buffer}
 */
function packPngBuffersToIco(entries) {
  const count = entries.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + count * dirEntrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved, must be 0
  header.writeUInt16LE(1, 2); // Image type: 1 = icon (.ICO)
  header.writeUInt16LE(count, 4); // Number of images

  const dirBuffers = [];
  const imageBuffers = [];

  for (const { size, buffer } of entries) {
    const entry = Buffer.alloc(dirEntrySize);
    const dim = size >= 256 ? 0 : size; // 0 denotes 256px in Windows ICO spec
    entry.writeUInt8(dim, 0); // Width
    entry.writeUInt8(dim, 1); // Height
    entry.writeUInt8(0, 2); // Color palette count (0 = no palette)
    entry.writeUInt8(0, 3); // Reserved
    entry.writeUInt16LE(1, 4); // Color planes
    entry.writeUInt16LE(32, 6); // Bits per pixel (RGBA)
    entry.writeUInt32LE(buffer.length, 8); // Size of image data in bytes
    entry.writeUInt32LE(offset, 12); // Offset from start of file

    offset += buffer.length;
    dirBuffers.push(entry);
    imageBuffers.push(buffer);
  }

  return Buffer.concat([header, ...dirBuffers, ...imageBuffers]);
}

function validateIcoFile(filePath, minBytes = 5120, expectedSizes = ICO_SIZES) {
  if (!fs.existsSync(filePath)) return { ok: false, reason: 'missing' };
  const buf = fs.readFileSync(filePath);
  if (buf.length < Math.max(22, minBytes)) {
    return { ok: false, reason: `size too small (${buf.length} bytes)` };
  }
  const b0 = buf[0];
  const b1 = buf[1];
  const b2 = buf[2];
  const b3 = buf[3];
  if (b0 !== 0x00 || b1 !== 0x00 || b2 !== 0x01 || b3 !== 0x00) {
    return { ok: false, reason: 'invalid ICONDIR magic header (expected 00 00 01 00)' };
  }
  const count = buf.readUInt16LE(4);
  if (count < 1 || buf.length < 6 + count * 16) {
    return { ok: false, reason: `invalid entry count (${count})` };
  }

  const foundSizes = new Set();
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16;
    const w = buf[base] === 0 ? 256 : buf[base];
    const h = buf[base + 1] === 0 ? 256 : buf[base + 1];
    const size = buf.readUInt32LE(base + 8);
    const offset = buf.readUInt32LE(base + 12);
    if (size === 0 || offset + size > buf.length) {
      return { ok: false, reason: `corrupt entry #${i}` };
    }
    if (w === h) foundSizes.add(w);
  }

  if (expectedSizes) {
    for (const req of expectedSizes) {
      if (!foundSizes.has(req)) {
        return { ok: false, reason: `missing required size ${req}x${req}` };
      }
    }
  }
  return { ok: true, bytes: buf.length, count };
}

function createSquircleMaskSvg(size, radiusRatio) {
  const r = Math.round(size * radiusRatio);
  return Buffer.from(
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">` +
      `<rect x="0" y="0" width="${size}" height="${size}" rx="${r}" ry="${r}" fill="#FFFFFF"/>` +
      `</svg>`
  );
}

async function generateFromLogoSource(source) {
  const sharpModule = await import('sharp');
  const sharp = sharpModule.default || sharpModule;

  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });

  const pad = Math.round(MASTER_SIZE * PADDING_RATIO);
  const innerSize = MASTER_SIZE - pad * 2;

  // Step 1: Fit source logo cleanly inside white square with ~4% padding (no clipping)
  const containedInner = await sharp(source.abs)
    .rotate()
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .resize(innerSize, innerSize, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 1 },
      kernel: sharp.kernel.lanczos3,
    })
    .png()
    .toBuffer();

  // Step 2: Center onto 512x512 white canvas
  const squareWhite = await sharp({
    create: {
      width: MASTER_SIZE,
      height: MASTER_SIZE,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: containedInner, top: pad, left: pad }])
    .png()
    .toBuffer();

  // Step 3: Apply rounded squircle mask (transparent corners, white inner card)
  const maskSvg = createSquircleMaskSvg(MASTER_SIZE, SQUIRCLE_RADIUS_RATIO);
  const masterBuffer = await sharp(squareWhite)
    .composite([{ input: maskSvg, blend: 'dest-in' }])
    .ensureAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();

  // Output 1: build/icon.png (512x512 RGBA)
  fs.writeFileSync(OUT_ICON_PNG, masterBuffer);

  // Output 2: build/tray-icon.png (64x64 RGBA)
  const trayBuffer = await sharp(masterBuffer)
    .resize(64, 64, { kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9 })
    .toBuffer();
  fs.writeFileSync(OUT_TRAY_PNG, trayBuffer);

  // Output 3: public/logo.png (256x256 RGBA)
  const publicLogoBuffer = await sharp(masterBuffer)
    .resize(256, 256, { kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9 })
    .toBuffer();
  fs.writeFileSync(OUT_PUBLIC_LOGO, publicLogoBuffer);

  // Output 4: build/icon.ico & public/favicon.ico (7 PNG-in-ICO frames)
  const icoEntries = [];
  for (const size of ICO_SIZES) {
    const buf =
      size === 256
        ? publicLogoBuffer
        : size === 64
        ? trayBuffer
        : await sharp(masterBuffer)
            .resize(size, size, { kernel: sharp.kernel.lanczos3 })
            .png({ compressionLevel: 9 })
            .toBuffer();
    icoEntries.push({ size, buffer: buf });
  }

  const icoBuffer = packPngBuffersToIco(icoEntries);
  fs.writeFileSync(OUT_ICON_ICO, icoBuffer);
  fs.writeFileSync(OUT_FAVICON_ICO, icoBuffer);

  // Validate generated ICO files strictly
  const mainCheck = validateIcoFile(OUT_ICON_ICO, 5120, ICO_SIZES);
  if (!mainCheck.ok) {
    throw new Error(`Xác thực build/icon.ico thất bại: ${mainCheck.reason}`);
  }
  const faviconCheck = validateIcoFile(OUT_FAVICON_ICO, 5120, ICO_SIZES);
  if (!faviconCheck.ok) {
    throw new Error(`Xác thực public/favicon.ico thất bại: ${faviconCheck.reason}`);
  }

  console.log(`Đã sinh bộ icon MY WORK từ ${source.rel}`);
  console.log(
    `  - build/icon.ico (${mainCheck.bytes} bytes, ${mainCheck.count} kích thước: ${ICO_SIZES.join(', ')})`
  );
  console.log(`  - public/favicon.ico (${faviconCheck.bytes} bytes)`);
  console.log(`  - build/icon.png (512x512, ${masterBuffer.length} bytes)`);
  console.log(`  - build/tray-icon.png (64x64, ${trayBuffer.length} bytes)`);
  console.log(`  - public/logo.png (256x256, ${publicLogoBuffer.length} bytes)`);
}

async function runFallbackIfNeeded() {
  const icoCheck = validateIcoFile(OUT_ICON_ICO, 1000, [256]);
  if (!icoCheck.ok || !fs.existsSync(OUT_ICON_PNG)) {
    console.log(
      'Không tìm thấy build/logo-source.* -> sinh icon dự phòng qua scripts/generate-icon.mjs...'
    );
    execFileSync(process.execPath, [LEGACY_GENERATOR], { stdio: 'inherit', cwd: ROOT });
    const recheck = validateIcoFile(OUT_ICON_ICO, 1000, [256]);
    if (!recheck.ok) {
      throw new Error(`Không thể sinh build/icon.ico dự phòng: ${recheck.reason}`);
    }
  }
  // Ensure tray-icon.png and public/logo.png also exist in fallback mode
  if (!fs.existsSync(OUT_TRAY_PNG) && fs.existsSync(OUT_ICON_PNG)) {
    fs.copyFileSync(OUT_ICON_PNG, OUT_TRAY_PNG);
  }
  if (!fs.existsSync(OUT_PUBLIC_LOGO) && fs.existsSync(OUT_ICON_PNG)) {
    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
    fs.copyFileSync(OUT_ICON_PNG, OUT_PUBLIC_LOGO);
  }
  if (!fs.existsSync(OUT_FAVICON_ICO) && fs.existsSync(OUT_ICON_ICO)) {
    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
    fs.copyFileSync(OUT_ICON_ICO, OUT_FAVICON_ICO);
  }
  console.log(`Đã xác thực icon dự phòng build/icon.ico (${fs.statSync(OUT_ICON_ICO).size} bytes).`);
}

async function main() {
  const source = findLogoSource();
  if (source) {
    await generateFromLogoSource(source);
  } else {
    await runFallbackIfNeeded();
  }
}

main().catch((err) => {
  console.error('[ensure-icon] Lỗi:', err instanceof Error ? err.message : err);
  process.exit(1);
});

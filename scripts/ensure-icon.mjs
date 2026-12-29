import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/**
 * Ensures build/icon.ico exists, is non-empty, has a valid ICO header,
 * and contains at least a 256x256 image entry required by electron-builder.
 */
const ROOT = process.cwd();
const ICON_ICO = path.join(ROOT, 'build', 'icon.ico');
const ICON_PNG = path.join(ROOT, 'build', 'icon.png');
const GENERATOR = path.join(ROOT, 'scripts', 'generate-icon.mjs');

function isValidIco(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const buf = fs.readFileSync(filePath);
    if (buf.length < 22) return false;
    // ICO header: reserved=0, type=1, count>=1
    const reserved = buf.readUInt16LE(0);
    const type = buf.readUInt16LE(2);
    const count = buf.readUInt16LE(4);
    if (reserved !== 0 || type !== 1 || count < 1) return false;
    if (buf.length < 6 + count * 16) return false;

    let has256 = false;
    for (let i = 0; i < count; i++) {
      const base = 6 + i * 16;
      const w = buf[base]; // 0 means 256px in ICO format
      const h = buf[base + 1];
      const size = buf.readUInt32LE(base + 8);
      const offset = buf.readUInt32LE(base + 12);
      if (size === 0 || offset + size > buf.length) return false;
      if (w === 0 && h === 0) has256 = true;
    }
    return has256;
  } catch {
    return false;
  }
}

if (!isValidIco(ICON_ICO) || !fs.existsSync(ICON_PNG)) {
  console.log('build/icon.ico missing or invalid -> generating via scripts/generate-icon.mjs...');
  execFileSync(process.execPath, [GENERATOR], { stdio: 'inherit', cwd: ROOT });
  if (!isValidIco(ICON_ICO)) {
    throw new Error('Failed to generate a valid 256x256 build/icon.ico file.');
  }
} else {
  const bytes = fs.statSync(ICON_ICO).size;
  console.log(`Verified build/icon.ico (${bytes} bytes, valid ICO with 256x256 entry).`);
}

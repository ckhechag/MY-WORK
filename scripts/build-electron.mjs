import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Compiles Electron main & preload processes to CommonJS (.cjs) using esbuild.
 * - Loads local .env (without overriding existing CI / GitHub Actions process.env values).
 * - Embeds GOOGLE_DESKTOP_CLIENT_ID and GOOGLE_DESKTOP_CLIENT_SECRET at build time via esbuild `define`.
 * - Logs only safe status indicators (Configured / Empty), never printing secret values.
 */

const ROOT = process.cwd();

function loadDotEnvIfPresent(filePath) {
  if (!fs.existsSync(filePath)) return;
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let value = line.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1).trim();
      }
      if (!(key in process.env) || !process.env[key]) {
        process.env[key] = value;
      }
    }
  } catch {
    // ignore unreadable .env
  }
}

loadDotEnvIfPresent(path.join(ROOT, '.env'));

const embeddedClientId = (process.env.GOOGLE_DESKTOP_CLIENT_ID || '').replace(/[\r\n]+/g, '').trim();
const embeddedClientSecret = (process.env.GOOGLE_DESKTOP_CLIENT_SECRET || '').replace(/[\r\n]+/g, '').trim();

console.log(
  `[build:electron] Embedded Google OAuth -> Client ID: ${embeddedClientId ? 'Configured' : 'Empty'}, Client Secret: ${embeddedClientSecret ? 'Configured' : 'Empty'}`
);

fs.mkdirSync(path.join(ROOT, 'dist-electron'), { recursive: true });

await esbuild.build({
  entryPoints: [path.join(ROOT, 'electron', 'main.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron', 'electron-updater'],
  outfile: path.join(ROOT, 'dist-electron', 'main.cjs'),
  define: {
    __EMBEDDED_GOOGLE_DESKTOP_CLIENT_ID__: JSON.stringify(embeddedClientId),
    __EMBEDDED_GOOGLE_DESKTOP_CLIENT_SECRET__: JSON.stringify(embeddedClientSecret),
  },
});

await esbuild.build({
  entryPoints: [path.join(ROOT, 'electron', 'preload.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outfile: path.join(ROOT, 'dist-electron', 'preload.cjs'),
});

console.log('[build:electron] Built dist-electron/main.cjs and dist-electron/preload.cjs successfully.');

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

function resolveRepoSlugFromPackageJson() {
  try {
    const pkgPath = path.join(ROOT, 'package.json');
    if (!fs.existsSync(pkgPath)) return '';
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    const publishList = Array.isArray(pkg?.build?.publish)
      ? pkg.build.publish
      : pkg?.build?.publish
      ? [pkg.build.publish]
      : [];
    const gh = publishList.find((p) => p && p.provider === 'github');
    if (gh?.owner && gh?.repo && !String(gh.owner).startsWith('REPLACE_')) {
      return `${String(gh.owner).trim()}/${String(gh.repo).trim()}`;
    }
    const repoField = pkg?.repository;
    const rawUrl = typeof repoField === 'string' ? repoField : repoField?.url || '';
    const match = String(rawUrl).match(/github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
    if (match?.[1]) return match[1].trim();
  } catch {
    // ignore unreadable package.json
  }
  return '';
}

const rawRunNumber = Number(process.env.GITHUB_RUN_NUMBER || 0);
const bundledBuildNumber = Number.isFinite(rawRunNumber) && rawRunNumber > 0 ? Math.floor(rawRunNumber) : 0;
const githubRepoSlug = (process.env.GITHUB_REPOSITORY || resolveRepoSlugFromPackageJson() || '')
  .replace(/[\r\n]+/g, '')
  .trim();

console.log(
  `[build:electron] Embedded Google OAuth -> Client ID: ${embeddedClientId ? 'Configured' : 'Empty'}, Client Secret: ${embeddedClientSecret ? 'Configured' : 'Empty'}`
);
console.log(
  `[build:electron] Embedded OTA Metadata -> Build #${bundledBuildNumber}, Repo: ${githubRepoSlug || 'auto (app-update.yml)'}`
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
    __BUNDLED_BUILD_NUMBER__: JSON.stringify(bundledBuildNumber),
    __GITHUB_REPO_SLUG__: JSON.stringify(githubRepoSlug),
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

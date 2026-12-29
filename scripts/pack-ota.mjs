import AdmZip from 'adm-zip';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Packs the built Vite web bundle (`dist/`) into `ota-dist/my-work-ota-bundle.zip`
 * and generates `ota-dist/ota-manifest.json` with SHA-256 verification metadata.
 */

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const OTA_OUT_DIR = path.join(ROOT, 'ota-dist');
const ZIP_FILE_NAME = 'my-work-ota-bundle.zip';
const OTA_TAG = 'ota-latest';

function runGitSafe(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf-8' }).trim();
  } catch {
    return '';
  }
}

function resolveRepoSlug(pkg) {
  const fromEnv = (process.env.GITHUB_REPOSITORY || '').trim();
  if (fromEnv && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fromEnv)) {
    return fromEnv;
  }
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
  return 'giaitri849/MY-WORK';
}

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.error('[pack-ota] Error: dist/index.html not found. Run `npm run build:web` first.');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
const appVersion = String(pkg.version || '1.0.0').trim();
const minAppVersion = String(
  process.env.OTA_MIN_APP_VERSION || pkg.otaMinAppVersion || appVersion
).trim();

const rawBuildNum = Number(process.env.GITHUB_RUN_NUMBER || process.env.OTA_BUILD_NUMBER || 1);
const buildNumber = Number.isFinite(rawBuildNum) && rawBuildNum > 0 ? Math.floor(rawBuildNum) : 1;

const rawSha = (process.env.GITHUB_SHA || runGitSafe(['rev-parse', 'HEAD']) || 'local').trim();
const commitSha = rawSha.slice(0, 7);

const envChangelog = (process.env.OTA_CHANGELOG || '').trim();
const gitMessage = runGitSafe(['log', '-1', '--pretty=%B']);
const changelog = (
  envChangelog ||
  gitMessage ||
  `Cap nhat tinh nang va toi uu hieu nang cho MY WORK #${buildNumber}`
).slice(0, 4000);

const repoSlug = resolveRepoSlug(pkg);
const webVersion = `${appVersion} (Bản cập nhật #${buildNumber})`;

fs.rmSync(OTA_OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OTA_OUT_DIR, { recursive: true });

// Pack dist/ contents directly at zip root so `index.html` is at top level
const zip = new AdmZip();
zip.addLocalFolder(DIST_DIR);

const zipPath = path.join(OTA_OUT_DIR, ZIP_FILE_NAME);
zip.writeZip(zipPath);

const zipBuffer = fs.readFileSync(zipPath);
const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex').toLowerCase();
const sizeBytes = zipBuffer.byteLength;
const releasedAt = new Date().toISOString();
const zipUrl = `https://github.com/${repoSlug}/releases/download/${OTA_TAG}/${ZIP_FILE_NAME}`;

const manifest = {
  appVersion,
  minAppVersion,
  buildNumber,
  webVersion,
  commitSha,
  changelog,
  zipFileName: ZIP_FILE_NAME,
  zipUrl,
  sha256,
  sizeBytes,
  releasedAt,
};

const manifestPath = path.join(OTA_OUT_DIR, 'ota-manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

const releaseNotesMd = [
  `## MY WORK OTA — ${webVersion}`,
  '',
  `- **Phien ban loi tuong thich toi thieu**: \`v${minAppVersion}\``,
  `- **Commit**: \`${commitSha}\``,
  `- **Dung luong goi OTA**: \`${(sizeBytes / (1024 * 1024)).toFixed(2)} MB\``,
  `- **SHA-256**: \`${sha256}\``,
  `- **Phat hanh luc**: \`${releasedAt}\``,
  '',
  '### Noi dung cap nhat',
  changelog,
].join('\n');
fs.writeFileSync(path.join(OTA_OUT_DIR, 'release-notes.md'), releaseNotesMd, 'utf-8');

console.log('[pack-ota] Successfully created OTA bundle:');
console.log(`  - File: ${zipPath} (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB)`);
console.log(`  - Manifest: ${manifestPath}`);
console.log(`  - Web version: ${webVersion}`);
console.log(`  - SHA-256: ${sha256}`);
console.log(`  - Download URL: ${zipUrl}`);

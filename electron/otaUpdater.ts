import { app, BrowserWindow, net } from 'electron';
import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

declare const __BUNDLED_BUILD_NUMBER__: number | undefined;
declare const __GITHUB_REPO_SLUG__: string | undefined;

export interface OtaManifest {
  appVersion: string;
  minAppVersion: string;
  buildNumber: number;
  webVersion: string;
  commitSha: string;
  changelog: string;
  zipFileName: string;
  zipUrl: string;
  sha256: string;
  sizeBytes: number;
  releasedAt: string;
}

export interface OtaState {
  activeBuildNumber: number;
  activeWebVersion: string;
  activeDir: string;
  previousDir?: string;
  previousBuildNumber?: number;
  previousWebVersion?: string;
  stagedBuildNumber?: number;
  stagedWebVersion?: string;
  stagedDir?: string;
  stagedChangelog?: string;
  stagedSha256?: string;
  targetAppVersion: string;
  pendingConfirm: boolean;
  lastUpdatedAt?: string;
}

export interface ActiveWebEntry {
  indexPath: string;
  source: 'ota' | 'bundled';
  buildNumber: number;
  webVersion: string;
  pendingConfirm: boolean;
}

export interface OtaDownloadProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

const OTA_ROOT_DIR_NAME = 'ota-updates';
const OTA_STATE_FILE_NAME = 'ota-state.json';
const OTA_TAG = 'ota-latest';
const BOOT_HEALTH_TIMEOUT_MS = 8_000;
const MAX_OTA_ZIP_BYTES = 80 * 1024 * 1024; // 80 MB safety cap
const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
]);

let bootHealthTimer: NodeJS.Timeout | null = null;
let activeRollbackCleanup: (() => void) | null = null;
let activeBootWindow: BrowserWindow | null = null;

export function getBundledBuildNumber(): number {
  try {
    if (typeof __BUNDLED_BUILD_NUMBER__ === 'number' && Number.isFinite(__BUNDLED_BUILD_NUMBER__)) {
      return Math.max(0, Math.floor(__BUNDLED_BUILD_NUMBER__));
    }
  } catch {
    // ignore undefined define in plain ts-node contexts
  }
  return 0;
}

export function getGitHubRepoSlug(): string {
  // 1. Embedded at build time via esbuild define
  try {
    if (typeof __GITHUB_REPO_SLUG__ === 'string' && __GITHUB_REPO_SLUG__.trim()) {
      const cleaned = __GITHUB_REPO_SLUG__.trim();
      if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned)) {
        return cleaned;
      }
    }
  } catch {
    // ignore
  }

  // 2. Packaged app-update.yml written by electron-builder
  try {
    const updateYmlPath = path.join(process.resourcesPath || '', 'app-update.yml');
    if (updateYmlPath && fs.existsSync(updateYmlPath)) {
      const yml = fs.readFileSync(updateYmlPath, 'utf-8');
      const ownerMatch = yml.match(/^owner:\s*['"]?([^\s'"]+)['"]?/m);
      const repoMatch = yml.match(/^repo:\s*['"]?([^\s'"]+)['"]?/m);
      if (ownerMatch?.[1] && repoMatch?.[1] && !ownerMatch[1].startsWith('REPLACE_')) {
        return `${ownerMatch[1]}/${repoMatch[1]}`;
      }
    }
  } catch {
    // ignore
  }

  // 3. Fallback to package.json build.publish / repository
  try {
    const pkgPath = path.join(app.getAppPath(), 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf-8');
    type PublishEntry = { provider?: string; owner?: string; repo?: string };
    const pkg = JSON.parse(raw) as {
      build?: { publish?: PublishEntry | PublishEntry[] };
      repository?: string | { url?: string };
    };
    const publishList = Array.isArray(pkg.build?.publish)
      ? pkg.build?.publish
      : pkg.build?.publish
      ? [pkg.build.publish]
      : [];
    const gh = publishList.find((p) => p.provider === 'github');
    if (gh?.owner && gh?.repo && !gh.owner.startsWith('REPLACE_')) {
      return `${gh.owner}/${gh.repo}`;
    }
    const repoUrl = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
    const match = repoUrl.match(/github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
    if (match?.[1]) return match[1].trim();
  } catch {
    // ignore
  }

  return '';
}

export function getOtaRootDir(): string {
  return path.join(app.getPath('userData'), OTA_ROOT_DIR_NAME);
}

function getOtaStatePath(): string {
  return path.join(getOtaRootDir(), OTA_STATE_FILE_NAME);
}

export function getBundledIndexPath(): string {
  return path.join(app.getAppPath(), 'dist', 'index.html');
}

function ensureOtaRoot(): void {
  fs.mkdirSync(getOtaRootDir(), { recursive: true });
}

export function formatWebVersion(appVersion: string, buildNumber: number): string {
  if (buildNumber > 0) {
    return `${appVersion} (Bản cập nhật #${buildNumber})`;
  }
  return `${appVersion} (Gốc)`;
}

export function readOtaState(): OtaState | null {
  try {
    const raw = fs.readFileSync(getOtaStatePath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<OtaState>;
    if (
      typeof parsed.activeBuildNumber !== 'number' ||
      typeof parsed.activeDir !== 'string' ||
      typeof parsed.targetAppVersion !== 'string'
    ) {
      return null;
    }
    return {
      activeBuildNumber: parsed.activeBuildNumber,
      activeWebVersion:
        typeof parsed.activeWebVersion === 'string'
          ? parsed.activeWebVersion
          : formatWebVersion(parsed.targetAppVersion, parsed.activeBuildNumber),
      activeDir: parsed.activeDir,
      previousDir: typeof parsed.previousDir === 'string' ? parsed.previousDir : undefined,
      previousBuildNumber:
        typeof parsed.previousBuildNumber === 'number' ? parsed.previousBuildNumber : undefined,
      previousWebVersion:
        typeof parsed.previousWebVersion === 'string' ? parsed.previousWebVersion : undefined,
      stagedBuildNumber:
        typeof parsed.stagedBuildNumber === 'number' ? parsed.stagedBuildNumber : undefined,
      stagedWebVersion:
        typeof parsed.stagedWebVersion === 'string' ? parsed.stagedWebVersion : undefined,
      stagedDir: typeof parsed.stagedDir === 'string' ? parsed.stagedDir : undefined,
      stagedChangelog:
        typeof parsed.stagedChangelog === 'string' ? parsed.stagedChangelog : undefined,
      stagedSha256: typeof parsed.stagedSha256 === 'string' ? parsed.stagedSha256 : undefined,
      targetAppVersion: parsed.targetAppVersion,
      pendingConfirm: Boolean(parsed.pendingConfirm),
      lastUpdatedAt: typeof parsed.lastUpdatedAt === 'string' ? parsed.lastUpdatedAt : undefined,
    };
  } catch {
    return null;
  }
}

export function writeOtaState(state: OtaState): void {
  ensureOtaRoot();
  const statePath = getOtaStatePath();
  const tmpPath = `${statePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(tmpPath, statePath);
}

function isDirInsideOtaRoot(candidatePath: string): boolean {
  if (!candidatePath) return false;
  const resolvedRoot = path.resolve(getOtaRootDir());
  const resolvedCandidate = path.resolve(candidatePath);
  return resolvedCandidate.startsWith(resolvedRoot + path.sep);
}

function hasValidIndexHtml(dirPath?: string): boolean {
  if (!dirPath || !isDirInsideOtaRoot(dirPath)) return false;
  return fs.existsSync(path.join(dirPath, 'index.html'));
}

function safeRemoveDir(dirPath?: string): void {
  if (!dirPath) return;
  try {
    if (isDirInsideOtaRoot(dirPath) && fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup failures
  }
}

export function clearAllOtaFiles(): void {
  try {
    const root = getOtaRootDir();
    if (fs.existsSync(root)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup failures
  }
}

export function cleanupOldOtaDirs(keepDirs: Array<string | undefined>): void {
  try {
    const root = getOtaRootDir();
    if (!fs.existsSync(root)) return;
    const keepSet = new Set(
      keepDirs.filter((d): d is string => Boolean(d)).map((d) => path.resolve(d))
    );
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!entry.name.startsWith('build-') && !entry.name.startsWith('tmp-')) continue;
      const fullPath = path.resolve(root, entry.name);
      if (!keepSet.has(fullPath)) {
        safeRemoveDir(fullPath);
      }
    }
  } catch {
    // ignore
  }
}

/**
 * Compares two semantic version strings (e.g., "1.0.2" >= "1.0.0").
 */
export function semverGte(current: string, minimum: string): boolean {
  const parse = (v: string): [number, number, number] => {
    const clean = String(v || '0.0.0').trim().replace(/^v/i, '').split('-')[0];
    const parts = clean.split('.').map((p) => {
      const n = Number.parseInt(p, 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  };
  const a = parse(current);
  const b = parse(minimum);
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return true;
}

export function getActiveWebEntryPath(): ActiveWebEntry {
  const appVersion = app.getVersion();
  const bundledBuild = getBundledBuildNumber();
  const bundledEntry: ActiveWebEntry = {
    indexPath: getBundledIndexPath(),
    source: 'bundled',
    buildNumber: bundledBuild,
    webVersion: formatWebVersion(appVersion, bundledBuild),
    pendingConfirm: false,
  };

  if (!app.isPackaged) {
    return bundledEntry;
  }

  const state = readOtaState();
  if (!state) {
    return bundledEntry;
  }

  // Case 1: User installed a newer .exe -> purge old OTA bundles and run fresh bundled dist/
  if (state.targetAppVersion !== appVersion || bundledBuild > state.activeBuildNumber) {
    console.log(
      `[OTA] Detected newer bundled installer (app=${appVersion}, build=${bundledBuild}) vs state (app=${state.targetAppVersion}, build=${state.activeBuildNumber}). Clearing stale OTA cache.`
    );
    clearAllOtaFiles();
    return bundledEntry;
  }

  // Case 2: Valid staged update waiting to be applied automatically on next boot
  if (state.stagedDir && hasValidIndexHtml(state.stagedDir) && (state.stagedBuildNumber || 0) > state.activeBuildNumber) {
    const nextState: OtaState = {
      activeBuildNumber: state.stagedBuildNumber!,
      activeWebVersion:
        state.stagedWebVersion || formatWebVersion(appVersion, state.stagedBuildNumber!),
      activeDir: state.stagedDir,
      previousDir: hasValidIndexHtml(state.activeDir) ? state.activeDir : state.previousDir,
      previousBuildNumber: hasValidIndexHtml(state.activeDir)
        ? state.activeBuildNumber
        : state.previousBuildNumber,
      previousWebVersion: hasValidIndexHtml(state.activeDir)
        ? state.activeWebVersion
        : state.previousWebVersion,
      targetAppVersion: appVersion,
      pendingConfirm: true,
      lastUpdatedAt: new Date().toISOString(),
    };
    writeOtaState(nextState);
    console.log(`[OTA] Promoting staged OTA build #${nextState.activeBuildNumber} on launch.`);
    return {
      indexPath: path.join(nextState.activeDir, 'index.html'),
      source: 'ota',
      buildNumber: nextState.activeBuildNumber,
      webVersion: nextState.activeWebVersion,
      pendingConfirm: true,
    };
  }

  // Case 3: Active OTA directory exists and has valid index.html
  if (hasValidIndexHtml(state.activeDir)) {
    return {
      indexPath: path.join(state.activeDir, 'index.html'),
      source: 'ota',
      buildNumber: state.activeBuildNumber,
      webVersion: state.activeWebVersion,
      pendingConfirm: state.pendingConfirm,
    };
  }

  // Fallback to previousDir if valid
  if (hasValidIndexHtml(state.previousDir)) {
    const recoveredState: OtaState = {
      activeBuildNumber: state.previousBuildNumber || bundledBuild,
      activeWebVersion: state.previousWebVersion || formatWebVersion(appVersion, state.previousBuildNumber || bundledBuild),
      activeDir: state.previousDir!,
      targetAppVersion: appVersion,
      pendingConfirm: false,
      lastUpdatedAt: new Date().toISOString(),
    };
    writeOtaState(recoveredState);
    return {
      indexPath: path.join(recoveredState.activeDir, 'index.html'),
      source: 'ota',
      buildNumber: recoveredState.activeBuildNumber,
      webVersion: recoveredState.activeWebVersion,
      pendingConfirm: false,
    };
  }

  return bundledEntry;
}

export function getCurrentOtaInfo(): {
  appVersion: string;
  buildNumber: number;
  webVersion: string;
  source: 'ota' | 'bundled';
  repoSlug: string;
  pendingConfirm: boolean;
  stagedBuildNumber?: number;
  stagedWebVersion?: string;
  stagedChangelog?: string;
  stagedSha256?: string;
} {
  const appVersion = app.getVersion();
  const bundledBuild = getBundledBuildNumber();
  const state = readOtaState();
  const repoSlug = getGitHubRepoSlug();

  const useOta =
    state &&
    state.targetAppVersion === appVersion &&
    state.activeBuildNumber >= bundledBuild &&
    hasValidIndexHtml(state.activeDir);

  if (useOta && state) {
    return {
      appVersion,
      buildNumber: state.activeBuildNumber,
      webVersion: state.activeWebVersion,
      source: 'ota',
      repoSlug,
      pendingConfirm: state.pendingConfirm,
      stagedBuildNumber: state.stagedBuildNumber,
      stagedWebVersion: state.stagedWebVersion,
      stagedChangelog: state.stagedChangelog,
      stagedSha256: state.stagedSha256,
    };
  }

  return {
    appVersion,
    buildNumber: bundledBuild,
    webVersion: formatWebVersion(appVersion, bundledBuild),
    source: 'bundled',
    repoSlug,
    pendingConfirm: false,
    stagedBuildNumber: state?.stagedBuildNumber,
    stagedWebVersion: state?.stagedWebVersion,
    stagedChangelog: state?.stagedChangelog,
    stagedSha256: state?.stagedSha256,
  };
}

export function clearBootHealthTimer(): void {
  if (bootHealthTimer) {
    clearTimeout(bootHealthTimer);
    bootHealthTimer = null;
  }
  if (activeRollbackCleanup) {
    activeRollbackCleanup();
    activeRollbackCleanup = null;
  }
  activeBootWindow = null;
}

export function rollbackOta(
  win: BrowserWindow | null,
  reason: string,
  onRolledBack?: (entry: ActiveWebEntry, reason: string) => void
): void {
  clearBootHealthTimer();
  const appVersion = app.getVersion();
  const bundledBuild = getBundledBuildNumber();
  const state = readOtaState();
  const failedDir = state?.activeDir;

  console.warn(`[OTA] Auto-Rollback triggered: ${reason}`);

  let targetEntry: ActiveWebEntry;
  if (state?.previousDir && state.previousDir !== failedDir && hasValidIndexHtml(state.previousDir)) {
    const recoveredState: OtaState = {
      activeBuildNumber: state.previousBuildNumber || bundledBuild,
      activeWebVersion:
        state.previousWebVersion ||
        formatWebVersion(appVersion, state.previousBuildNumber || bundledBuild),
      activeDir: state.previousDir,
      targetAppVersion: appVersion,
      pendingConfirm: false,
      lastUpdatedAt: new Date().toISOString(),
    };
    writeOtaState(recoveredState);
    safeRemoveDir(failedDir);
    targetEntry = {
      indexPath: path.join(recoveredState.activeDir, 'index.html'),
      source: 'ota',
      buildNumber: recoveredState.activeBuildNumber,
      webVersion: recoveredState.activeWebVersion,
      pendingConfirm: false,
    };
  } else {
    clearAllOtaFiles();
    targetEntry = {
      indexPath: getBundledIndexPath(),
      source: 'bundled',
      buildNumber: bundledBuild,
      webVersion: formatWebVersion(appVersion, bundledBuild),
      pendingConfirm: false,
    };
  }

  if (win && !win.isDestroyed()) {
    void win.loadFile(targetEntry.indexPath);
  }
  onRolledBack?.(targetEntry, reason);
}

/**
 * Starts the 8-second Auto-Rollback Guard after loading a newly activated OTA bundle.
 * If the renderer fails to call confirmBootHealthy() within 8s (or crashes / fails to load),
 * MY WORK automatically restores the previous stable bundle or the bundled .exe dist/.
 */
export function startBootHealthGuard(
  win: BrowserWindow,
  onRolledBack?: (entry: ActiveWebEntry, reason: string) => void
): void {
  clearBootHealthTimer();
  activeBootWindow = win;

  const onDidFailLoad = (
    _evt: Electron.Event,
    errorCode: number,
    errorDescription: string,
    _validatedURL: string,
    isMainFrame: boolean
  ) => {
    if (!isMainFrame || errorCode === -3 /* ERR_ABORTED */) return;
    rollbackOta(win, `Lỗi nạp giao diện OTA (${errorCode}: ${errorDescription})`, onRolledBack);
  };

  const onRenderProcessGone = (_evt: Electron.Event, details: Electron.RenderProcessGoneDetails) => {
    if (details.reason === 'clean-exit') return;
    rollbackOta(win, `Tiến trình giao diện dừng bất thường (${details.reason})`, onRolledBack);
  };

  win.webContents.on('did-fail-load', onDidFailLoad);
  win.webContents.on('render-process-gone', onRenderProcessGone);

  activeRollbackCleanup = () => {
    if (!win.isDestroyed()) {
      win.webContents.removeListener('did-fail-load', onDidFailLoad);
      win.webContents.removeListener('render-process-gone', onRenderProcessGone);
    }
  };

  bootHealthTimer = setTimeout(() => {
    const state = readOtaState();
    if (state?.pendingConfirm && activeBootWindow === win) {
      rollbackOta(
        win,
        'Giao diện OTA không phản hồi xác nhận khởi chạy khỏe mạnh sau 8 giây',
        onRolledBack
      );
    }
  }, BOOT_HEALTH_TIMEOUT_MS);
}

/**
 * Called by React App.tsx immediately after mounting cleanly.
 * Marks active OTA bundle as healthy and removes obsolete older bundles.
 */
export function confirmBootHealthy(): {
  ok: boolean;
  source: 'ota' | 'bundled';
  webVersion: string;
  buildNumber: number;
} {
  clearBootHealthTimer();
  const appVersion = app.getVersion();
  const bundledBuild = getBundledBuildNumber();
  const state = readOtaState();

  if (state && state.targetAppVersion === appVersion && hasValidIndexHtml(state.activeDir)) {
    if (state.pendingConfirm) {
      const confirmed: OtaState = {
        ...state,
        pendingConfirm: false,
        lastUpdatedAt: new Date().toISOString(),
      };
      writeOtaState(confirmed);
      console.log(`[OTA] Boot health confirmed for build #${confirmed.activeBuildNumber}.`);
    }
    cleanupOldOtaDirs([state.activeDir, state.previousDir, state.stagedDir]);
    return {
      ok: true,
      source: 'ota',
      webVersion: state.activeWebVersion,
      buildNumber: state.activeBuildNumber,
    };
  }

  return {
    ok: true,
    source: 'bundled',
    webVersion: formatWebVersion(appVersion, bundledBuild),
    buildNumber: bundledBuild,
  };
}

function isAllowedGitHubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_GITHUB_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export type OtaManifestCheckResult =
  | { status: 'ok'; manifest: OtaManifest }
  | { status: 'not-found'; message: string }
  | { status: 'error'; message: string };

function isValidManifestShape(data: unknown): data is OtaManifest {
  if (!data || typeof data !== 'object') return false;
  const m = data as Partial<OtaManifest>;
  return (
    typeof m.appVersion === 'string' &&
    typeof m.minAppVersion === 'string' &&
    typeof m.buildNumber === 'number' &&
    Number.isFinite(m.buildNumber) &&
    m.buildNumber > 0 &&
    typeof m.webVersion === 'string' &&
    typeof m.zipUrl === 'string' &&
    isAllowedGitHubUrl(m.zipUrl) &&
    typeof m.sha256 === 'string' &&
    /^[a-fA-F0-9]{64}$/.test(m.sha256.trim())
  );
}

export async function fetchOtaManifest(repoSlug?: string): Promise<OtaManifestCheckResult> {
  const slug = (repoSlug || getGitHubRepoSlug()).trim();
  if (!slug) {
    return {
      status: 'not-found',
      message: 'Chưa cấu hình kho GitHub phát hành gói OTA.',
    };
  }

  const manifestUrl = `https://github.com/${slug}/releases/download/${OTA_TAG}/ota-manifest.json?t=${Date.now()}`;
  if (!isAllowedGitHubUrl(manifestUrl)) {
    return {
      status: 'error',
      message: 'Địa chỉ máy chủ OTA không hợp lệ.',
    };
  }

  try {
    const res = await net.fetch(manifestUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });

    if (res.status === 404) {
      return {
        status: 'not-found',
        message: 'Kho GitHub chưa có gói cập nhật tính năng nóng (tag ota-latest).',
      };
    }

    if (!res.ok) {
      return {
        status: 'error',
        message: `Không thể đọc chỉ mục cập nhật OTA (HTTP ${res.status}).`,
      };
    }

    const data: unknown = await res.json();
    if (!isValidManifestShape(data)) {
      return {
        status: 'error',
        message: 'Tệp chỉ mục ota-manifest.json không hợp lệ hoặc thiếu chữ ký SHA-256.',
      };
    }

    return {
      status: 'ok',
      manifest: {
        ...data,
        sha256: data.sha256.trim().toLowerCase(),
        changelog: typeof data.changelog === 'string' ? data.changelog.slice(0, 4000) : '',
        commitSha: typeof data.commitSha === 'string' ? data.commitSha.slice(0, 16) : '',
        zipFileName: typeof data.zipFileName === 'string' ? data.zipFileName : 'my-work-ota-bundle.zip',
        sizeBytes: typeof data.sizeBytes === 'number' && data.sizeBytes >= 0 ? data.sizeBytes : 0,
        releasedAt: typeof data.releasedAt === 'string' ? data.releasedAt : new Date().toISOString(),
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    const lower = msg.toLowerCase();
    if (
      lower.includes('err_internet_disconnected') ||
      lower.includes('enotfound') ||
      lower.includes('etimedout') ||
      lower.includes('econnreset') ||
      lower.includes('econnrefused') ||
      lower.includes('fetch failed')
    ) {
      return {
        status: 'error',
        message: 'Không thể kết nối tới GitHub để kiểm tra tính năng mới. Vui lòng kiểm tra mạng.',
      };
    }
    return {
      status: 'error',
      message: 'Chưa thể kiểm tra gói tính năng mới từ GitHub lúc này.',
    };
  }
}

function verifySha256Hex(actualHex: string, expectedHex: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(actualHex) || !/^[a-f0-9]{64}$/i.test(expectedHex)) {
    return false;
  }
  const a = Buffer.from(actualHex.toLowerCase(), 'hex');
  const b = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractZipSafely(zipPath: string, targetDir: string): void {
  const resolvedTarget = path.resolve(targetDir);
  fs.mkdirSync(resolvedTarget, { recursive: true });

  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();

  for (const entry of entries) {
    const rawName = entry.entryName.replace(/\\/g, '/');
    if (!rawName || rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName)) {
      throw new Error(`Phát hiện đường dẫn không an toàn trong gói OTA: ${rawName}`);
    }

    // Reject symlink entries (POSIX mode 0120000 in upper 16 bits of external attr)
    const unixMode = (entry.attr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error('Phát hiện liên kết symbolic không được phép trong gói OTA.');
    }

    const normalized = path.posix.normalize(rawName);
    if (normalized.startsWith('../') || normalized === '..' || normalized.includes('/../')) {
      throw new Error(`Phát hiện path traversal trong gói OTA: ${rawName}`);
    }

    const destPath = path.resolve(resolvedTarget, normalized);
    if (destPath !== resolvedTarget && !destPath.startsWith(resolvedTarget + path.sep)) {
      throw new Error(`Đường dẫn giải nén vượt khỏi thư mục đích: ${rawName}`);
    }

    if (entry.isDirectory) {
      fs.mkdirSync(destPath, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, entry.getData());
    }
  }
}

export async function downloadAndStageOtaBundle(
  manifest: OtaManifest,
  onProgress?: (progress: OtaDownloadProgress) => void
): Promise<{ stagedDir: string; buildNumber: number; webVersion: string; sha256: string }> {
  if (!isAllowedGitHubUrl(manifest.zipUrl)) {
    throw new Error('URL tải gói OTA không nằm trên máy chủ GitHub hợp lệ.');
  }

  ensureOtaRoot();
  const root = getOtaRootDir();
  const tmpZipPath = path.join(root, `tmp-build-${manifest.buildNumber}-${Date.now()}.zip`);
  const tmpExtractDir = path.join(root, `tmp-extract-${manifest.buildNumber}-${Date.now()}`);
  const finalBuildDir = path.join(root, `build-${manifest.buildNumber}`);

  try {
    const res = await net.fetch(manifest.zipUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'Cache-Control': 'no-cache',
      },
    });

    if (!res.ok || !res.body) {
      throw new Error(`Tải gói cập nhật OTA thất bại (HTTP ${res.status}).`);
    }

    // Double-check final redirected host
    if (res.url && !isAllowedGitHubUrl(res.url)) {
      throw new Error('Chuyển hướng tải gói OTA tới máy chủ không được phép.');
    }

    const headerLength = Number(res.headers.get('content-length') || 0);
    const expectedTotal =
      headerLength > 0 ? headerLength : manifest.sizeBytes > 0 ? manifest.sizeBytes : 0;

    if (expectedTotal > MAX_OTA_ZIP_BYTES) {
      throw new Error('Dung lượng gói cập nhật OTA vượt quá giới hạn an toàn.');
    }

    const hasher = crypto.createHash('sha256');
    const outStream = fs.createWriteStream(tmpZipPath);
    const reader = res.body.getReader();
    let transferred = 0;
    const startedAt = Date.now();
    let lastEmitAt = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        transferred += value.byteLength;
        if (transferred > MAX_OTA_ZIP_BYTES) {
          throw new Error('Dung lượng gói cập nhật OTA vượt quá giới hạn an toàn.');
        }

        hasher.update(value);
        await new Promise<void>((resolve, reject) => {
          outStream.write(Buffer.from(value), (err) => {
            if (err) reject(err);
            else resolve();
          });
        });

        const now = Date.now();
        if (now - lastEmitAt >= 120 || (expectedTotal > 0 && transferred >= expectedTotal)) {
          lastEmitAt = now;
          const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
          const totalForPct = expectedTotal > 0 ? expectedTotal : transferred;
          const percent = Math.min(99, Math.round((transferred / totalForPct) * 100));
          onProgress?.({
            percent,
            transferred,
            total: totalForPct,
            bytesPerSecond: Math.round(transferred / elapsedSec),
          });
        }
      }
    } finally {
      await new Promise<void>((resolve) => outStream.end(() => resolve()));
    }

    // Strict SHA-256 verification before any extraction
    const actualSha256 = hasher.digest('hex').toLowerCase();
    if (!verifySha256Hex(actualSha256, manifest.sha256)) {
      throw new Error(
        'Kiểm tra toàn vẹn SHA-256 thất bại! Gói cập nhật có thể bị lỗi khi tải và đã được xóa an toàn.'
      );
    }

    onProgress?.({
      percent: 100,
      transferred,
      total: expectedTotal > 0 ? expectedTotal : transferred,
      bytesPerSecond: Math.round(transferred / Math.max(0.05, (Date.now() - startedAt) / 1000)),
    });

    // Safe extraction to temp folder first
    extractZipSafely(tmpZipPath, tmpExtractDir);

    // Handle optional single top-level wrapper folder (just in case)
    let sourceDir = tmpExtractDir;
    if (!fs.existsSync(path.join(sourceDir, 'index.html'))) {
      const children = fs.readdirSync(tmpExtractDir, { withFileTypes: true });
      if (children.length === 1 && children[0].isDirectory()) {
        const nested = path.join(tmpExtractDir, children[0].name);
        if (fs.existsSync(path.join(nested, 'index.html'))) {
          sourceDir = nested;
        }
      }
    }

    if (!fs.existsSync(path.join(sourceDir, 'index.html'))) {
      throw new Error('Gói OTA giải nén thành công nhưng thiếu tệp khởi chạy index.html.');
    }

    // Move into final build folder cleanly
    safeRemoveDir(finalBuildDir);
    if (sourceDir === tmpExtractDir) {
      fs.renameSync(tmpExtractDir, finalBuildDir);
    } else {
      fs.renameSync(sourceDir, finalBuildDir);
      safeRemoveDir(tmpExtractDir);
    }

    const appVersion = app.getVersion();
    const prevState = readOtaState();
    const bundledBuild = getBundledBuildNumber();
    const stagedState: OtaState = {
      activeBuildNumber:
        prevState && prevState.targetAppVersion === appVersion
          ? prevState.activeBuildNumber
          : bundledBuild,
      activeWebVersion:
        prevState && prevState.targetAppVersion === appVersion
          ? prevState.activeWebVersion
          : formatWebVersion(appVersion, bundledBuild),
      activeDir:
        prevState && prevState.targetAppVersion === appVersion ? prevState.activeDir : '',
      previousDir:
        prevState && prevState.targetAppVersion === appVersion ? prevState.previousDir : undefined,
      previousBuildNumber:
        prevState && prevState.targetAppVersion === appVersion
          ? prevState.previousBuildNumber
          : undefined,
      previousWebVersion:
        prevState && prevState.targetAppVersion === appVersion
          ? prevState.previousWebVersion
          : undefined,
      stagedBuildNumber: manifest.buildNumber,
      stagedWebVersion: manifest.webVersion || formatWebVersion(appVersion, manifest.buildNumber),
      stagedDir: finalBuildDir,
      stagedChangelog: manifest.changelog,
      stagedSha256: actualSha256,
      targetAppVersion: appVersion,
      pendingConfirm: prevState?.pendingConfirm ?? false,
      lastUpdatedAt: new Date().toISOString(),
    };

    writeOtaState(stagedState);

    return {
      stagedDir: finalBuildDir,
      buildNumber: manifest.buildNumber,
      webVersion: stagedState.stagedWebVersion!,
      sha256: actualSha256,
    };
  } finally {
    try {
      if (fs.existsSync(tmpZipPath)) fs.unlinkSync(tmpZipPath);
    } catch {
      // ignore
    }
    safeRemoveDir(tmpExtractDir);
  }
}

/**
 * Promotes the staged OTA bundle as active (pendingConfirm = true),
 * reloads BrowserWindow directly into the new bundle in ~2 seconds without reinstalling .exe,
 * and arms the 8-second Auto-Rollback Guard.
 */
export async function applyStagedOtaNow(
  win: BrowserWindow | null,
  onRolledBack?: (entry: ActiveWebEntry, reason: string) => void
): Promise<{ ok: boolean; error?: string; webVersion?: string; buildNumber?: number }> {
  const appVersion = app.getVersion();
  const bundledBuild = getBundledBuildNumber();
  const state = readOtaState();

  if (!state?.stagedDir || !hasValidIndexHtml(state.stagedDir) || !state.stagedBuildNumber) {
    return {
      ok: false,
      error: 'Không tìm thấy gói tính năng OTA đã tải sẵn để áp dụng.',
    };
  }

  const prevValidActive =
    state.targetAppVersion === appVersion && hasValidIndexHtml(state.activeDir);

  const promotedState: OtaState = {
    activeBuildNumber: state.stagedBuildNumber,
    activeWebVersion:
      state.stagedWebVersion || formatWebVersion(appVersion, state.stagedBuildNumber),
    activeDir: state.stagedDir,
    previousDir: prevValidActive ? state.activeDir : state.previousDir,
    previousBuildNumber: prevValidActive
      ? state.activeBuildNumber
      : state.previousBuildNumber ?? bundledBuild,
    previousWebVersion: prevValidActive
      ? state.activeWebVersion
      : state.previousWebVersion ?? formatWebVersion(appVersion, bundledBuild),
    targetAppVersion: appVersion,
    pendingConfirm: true,
    lastUpdatedAt: new Date().toISOString(),
  };

  writeOtaState(promotedState);

  if (win && !win.isDestroyed()) {
    startBootHealthGuard(win, onRolledBack);
    await win.loadFile(path.join(promotedState.activeDir, 'index.html'));
  }

  return {
    ok: true,
    webVersion: promotedState.activeWebVersion,
    buildNumber: promotedState.activeBuildNumber,
  };
}

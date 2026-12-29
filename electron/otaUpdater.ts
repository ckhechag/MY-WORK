import { app, BrowserWindow, net } from 'electron';
import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

declare const __BUNDLED_COMMIT_COUNT__: number | undefined;
declare const __BUNDLED_COMMIT_SHA__: string | undefined;
declare const __BUNDLED_COMMIT_TIMESTAMP__: number | undefined;
declare const __BUNDLED_FEATURES_JSON__: string | undefined;
declare const __OTA_REPO_SLUG__: string | undefined;

export interface OtaFeatureItem {
  sha: string;
  date: string;
  title: string;
  category?: string;
}

export interface OtaManifest {
  appVersion: string;
  minAppVersion: string;
  commitCount: number;
  commitSha: string;
  commitTimestamp: number;
  webVersion: string;
  headline: string;
  changelog: string;
  features: OtaFeatureItem[];
  zipFileName: string;
  zipUrl: string;
  sha256: string;
  sizeBytes: number;
  releasedAt: string;
}

export interface JustUpdatedInfo {
  webVersion: string;
  headline: string;
  commitCount: number;
  commitSha: string;
  features: OtaFeatureItem[];
}

export interface OtaState {
  activeCommitCount: number;
  activeCommitSha: string;
  activeCommitTimestamp: number;
  activeWebVersion: string;
  activeFeatures: OtaFeatureItem[];
  activeDir: string;
  previousDir?: string;
  previousCommitCount?: number;
  previousCommitSha?: string;
  previousCommitTimestamp?: number;
  previousWebVersion?: string;
  previousFeatures?: OtaFeatureItem[];
  stagedCommitCount?: number;
  stagedCommitSha?: string;
  stagedCommitTimestamp?: number;
  stagedWebVersion?: string;
  stagedDir?: string;
  stagedHeadline?: string;
  stagedChangelog?: string;
  stagedFeatures?: OtaFeatureItem[];
  stagedSha256?: string;
  justUpdatedInfo?: JustUpdatedInfo;
  targetAppVersion: string;
  pendingConfirm: boolean;
  lastUpdatedAt?: string;
}

export interface ActiveWebEntry {
  indexPath: string;
  source: 'ota' | 'bundled';
  commitCount: number;
  commitSha: string;
  commitTimestamp: number;
  webVersion: string;
  features: OtaFeatureItem[];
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
const REPO_SLUG_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
]);

let bootHealthTimer: NodeJS.Timeout | null = null;
let activeRollbackCleanup: (() => void) | null = null;
let activeBootWindow: BrowserWindow | null = null;

function sanitizeFeatures(input: unknown): OtaFeatureItem[] {
  if (!Array.isArray(input)) return [];
  const clean: OtaFeatureItem[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<OtaFeatureItem>;
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 240) : '';
    if (!title) continue;
    clean.push({
      sha: typeof raw.sha === 'string' ? raw.sha.trim().slice(0, 12) : '',
      date: typeof raw.date === 'string' ? raw.date.trim().slice(0, 40) : '',
      title,
      category: typeof raw.category === 'string' ? raw.category.trim().slice(0, 40) : 'Cải thiện',
    });
    if (clean.length >= 8) break;
  }
  return clean;
}

export function getBundledGitMeta(): {
  commitCount: number;
  commitSha: string;
  commitTimestamp: number;
  features: OtaFeatureItem[];
} {
  let commitCount = 0;
  let commitSha = '';
  let commitTimestamp = 0;
  let features: OtaFeatureItem[] = [];

  try {
    if (typeof __BUNDLED_COMMIT_COUNT__ === 'number' && Number.isFinite(__BUNDLED_COMMIT_COUNT__)) {
      commitCount = Math.max(0, Math.floor(__BUNDLED_COMMIT_COUNT__));
    }
  } catch {
    // ignore
  }
  try {
    if (typeof __BUNDLED_COMMIT_SHA__ === 'string') {
      commitSha = __BUNDLED_COMMIT_SHA__.trim().slice(0, 7);
    }
  } catch {
    // ignore
  }
  try {
    if (
      typeof __BUNDLED_COMMIT_TIMESTAMP__ === 'number' &&
      Number.isFinite(__BUNDLED_COMMIT_TIMESTAMP__)
    ) {
      commitTimestamp = Math.max(0, Math.floor(__BUNDLED_COMMIT_TIMESTAMP__));
    }
  } catch {
    // ignore
  }
  try {
    if (typeof __BUNDLED_FEATURES_JSON__ === 'string' && __BUNDLED_FEATURES_JSON__.trim()) {
      features = sanitizeFeatures(JSON.parse(__BUNDLED_FEATURES_JSON__));
    }
  } catch {
    features = [];
  }

  return { commitCount, commitSha, commitTimestamp, features };
}

export function getOtaRepoSlug(): string {
  // 1. Embedded at build time via esbuild define (OTA_RELEASE_REPO or GITHUB_REPOSITORY)
  try {
    if (typeof __OTA_REPO_SLUG__ === 'string' && __OTA_REPO_SLUG__.trim()) {
      const cleaned = __OTA_REPO_SLUG__.trim();
      if (REPO_SLUG_REGEX.test(cleaned)) {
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
        const candidate = `${ownerMatch[1]}/${repoMatch[1]}`;
        if (REPO_SLUG_REGEX.test(candidate)) return candidate;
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
      const candidate = `${gh.owner}/${gh.repo}`;
      if (REPO_SLUG_REGEX.test(candidate)) return candidate;
    }
    const repoUrl = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
    const match = repoUrl.match(/github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
    if (match?.[1] && REPO_SLUG_REGEX.test(match[1].trim())) {
      return match[1].trim();
    }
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

export function formatWebVersion(
  appVersion: string,
  commitCount: number,
  commitSha?: string
): string {
  const cleanVer = String(appVersion || '1.0.0').replace(/^v/i, '');
  if (commitCount > 0 && commitSha) {
    return `v${cleanVer} · Rev #${commitCount} (${commitSha})`;
  }
  if (commitCount > 0) {
    return `v${cleanVer} · Rev #${commitCount}`;
  }
  if (commitSha) {
    return `v${cleanVer} (${commitSha})`;
  }
  return `v${cleanVer} (Gốc)`;
}

export function readOtaState(): OtaState | null {
  try {
    const raw = fs.readFileSync(getOtaStatePath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<OtaState>;
    // Ignore legacy run_number states cleanly (no activeCommitCount)
    if (
      typeof parsed.activeCommitCount !== 'number' ||
      typeof parsed.activeDir !== 'string' ||
      typeof parsed.targetAppVersion !== 'string'
    ) {
      return null;
    }
    const sha = typeof parsed.activeCommitSha === 'string' ? parsed.activeCommitSha : '';
    return {
      activeCommitCount: parsed.activeCommitCount,
      activeCommitSha: sha,
      activeCommitTimestamp:
        typeof parsed.activeCommitTimestamp === 'number' ? parsed.activeCommitTimestamp : 0,
      activeWebVersion:
        typeof parsed.activeWebVersion === 'string'
          ? parsed.activeWebVersion
          : formatWebVersion(parsed.targetAppVersion, parsed.activeCommitCount, sha),
      activeFeatures: sanitizeFeatures(parsed.activeFeatures),
      activeDir: parsed.activeDir,
      previousDir: typeof parsed.previousDir === 'string' ? parsed.previousDir : undefined,
      previousCommitCount:
        typeof parsed.previousCommitCount === 'number' ? parsed.previousCommitCount : undefined,
      previousCommitSha:
        typeof parsed.previousCommitSha === 'string' ? parsed.previousCommitSha : undefined,
      previousCommitTimestamp:
        typeof parsed.previousCommitTimestamp === 'number'
          ? parsed.previousCommitTimestamp
          : undefined,
      previousWebVersion:
        typeof parsed.previousWebVersion === 'string' ? parsed.previousWebVersion : undefined,
      previousFeatures: sanitizeFeatures(parsed.previousFeatures),
      stagedCommitCount:
        typeof parsed.stagedCommitCount === 'number' ? parsed.stagedCommitCount : undefined,
      stagedCommitSha:
        typeof parsed.stagedCommitSha === 'string' ? parsed.stagedCommitSha : undefined,
      stagedCommitTimestamp:
        typeof parsed.stagedCommitTimestamp === 'number' ? parsed.stagedCommitTimestamp : undefined,
      stagedWebVersion:
        typeof parsed.stagedWebVersion === 'string' ? parsed.stagedWebVersion : undefined,
      stagedDir: typeof parsed.stagedDir === 'string' ? parsed.stagedDir : undefined,
      stagedHeadline:
        typeof parsed.stagedHeadline === 'string' ? parsed.stagedHeadline : undefined,
      stagedChangelog:
        typeof parsed.stagedChangelog === 'string' ? parsed.stagedChangelog : undefined,
      stagedFeatures: sanitizeFeatures(parsed.stagedFeatures),
      stagedSha256: typeof parsed.stagedSha256 === 'string' ? parsed.stagedSha256 : undefined,
      justUpdatedInfo:
        parsed.justUpdatedInfo &&
        typeof parsed.justUpdatedInfo === 'object' &&
        typeof parsed.justUpdatedInfo.webVersion === 'string'
          ? {
              webVersion: parsed.justUpdatedInfo.webVersion,
              headline:
                typeof parsed.justUpdatedInfo.headline === 'string'
                  ? parsed.justUpdatedInfo.headline
                  : '',
              commitCount: Number(parsed.justUpdatedInfo.commitCount || 0),
              commitSha:
                typeof parsed.justUpdatedInfo.commitSha === 'string'
                  ? parsed.justUpdatedInfo.commitSha
                  : '',
              features: sanitizeFeatures(parsed.justUpdatedInfo.features),
            }
          : undefined,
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
      if (
        !entry.name.startsWith('rev-') &&
        !entry.name.startsWith('build-') &&
        !entry.name.startsWith('tmp-')
      ) {
        continue;
      }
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

/**
 * Exact unified Git revision comparison rule:
 * Newer iff commit SHA differs AND (commitCount is higher OR same count with newer commitTimestamp).
 */
export function isManifestNewer(
  manifest: Pick<OtaManifest, 'commitCount' | 'commitSha' | 'commitTimestamp'>,
  current: { commitCount: number; commitSha: string; commitTimestamp: number }
): boolean {
  const isDifferentCommit = Boolean(
    manifest.commitSha && manifest.commitSha !== current.commitSha
  );
  const isNewerRevision =
    manifest.commitCount > current.commitCount ||
    (manifest.commitCount === current.commitCount &&
      manifest.commitTimestamp > current.commitTimestamp);
  return isDifferentCommit && isNewerRevision;
}

export function getActiveWebEntryPath(): ActiveWebEntry {
  const appVersion = app.getVersion();
  const bundled = getBundledGitMeta();
  const bundledEntry: ActiveWebEntry = {
    indexPath: getBundledIndexPath(),
    source: 'bundled',
    commitCount: bundled.commitCount,
    commitSha: bundled.commitSha,
    commitTimestamp: bundled.commitTimestamp,
    webVersion: formatWebVersion(appVersion, bundled.commitCount, bundled.commitSha),
    features: bundled.features,
    pendingConfirm: false,
  };

  if (!app.isPackaged) {
    return bundledEntry;
  }

  const state = readOtaState();
  if (!state) {
    return bundledEntry;
  }

  // Case 1: User installed a newer .exe (appVersion changed or bundled Git revision is strictly newer)
  const bundledIsNewer =
    state.targetAppVersion !== appVersion ||
    bundled.commitCount > state.activeCommitCount ||
    (bundled.commitCount === state.activeCommitCount &&
      bundled.commitTimestamp > state.activeCommitTimestamp &&
      bundled.commitSha !== state.activeCommitSha);

  if (bundledIsNewer) {
    console.log(
      `[OTA] Detected newer bundled installer (app=${appVersion}, rev=${bundled.commitCount}/${bundled.commitSha}) vs state (app=${state.targetAppVersion}, rev=${state.activeCommitCount}/${state.activeCommitSha}). Clearing stale OTA cache.`
    );
    clearAllOtaFiles();
    return bundledEntry;
  }

  // Case 2: Valid staged update waiting to be promoted automatically on next launch
  if (
    state.stagedDir &&
    hasValidIndexHtml(state.stagedDir) &&
    state.stagedCommitCount &&
    isManifestNewer(
      {
        commitCount: state.stagedCommitCount,
        commitSha: state.stagedCommitSha || '',
        commitTimestamp: state.stagedCommitTimestamp || 0,
      },
      {
        commitCount: state.activeCommitCount,
        commitSha: state.activeCommitSha,
        commitTimestamp: state.activeCommitTimestamp,
      }
    )
  ) {
    const webVer =
      state.stagedWebVersion ||
      formatWebVersion(appVersion, state.stagedCommitCount, state.stagedCommitSha);
    const nextState: OtaState = {
      activeCommitCount: state.stagedCommitCount,
      activeCommitSha: state.stagedCommitSha || '',
      activeCommitTimestamp: state.stagedCommitTimestamp || 0,
      activeWebVersion: webVer,
      activeFeatures: state.stagedFeatures || [],
      activeDir: state.stagedDir,
      previousDir: hasValidIndexHtml(state.activeDir) ? state.activeDir : state.previousDir,
      previousCommitCount: hasValidIndexHtml(state.activeDir)
        ? state.activeCommitCount
        : state.previousCommitCount,
      previousCommitSha: hasValidIndexHtml(state.activeDir)
        ? state.activeCommitSha
        : state.previousCommitSha,
      previousCommitTimestamp: hasValidIndexHtml(state.activeDir)
        ? state.activeCommitTimestamp
        : state.previousCommitTimestamp,
      previousWebVersion: hasValidIndexHtml(state.activeDir)
        ? state.activeWebVersion
        : state.previousWebVersion,
      previousFeatures: hasValidIndexHtml(state.activeDir)
        ? state.activeFeatures
        : state.previousFeatures,
      justUpdatedInfo: {
        webVersion: webVer,
        headline: state.stagedHeadline || (state.stagedFeatures?.[0]?.title ?? ''),
        commitCount: state.stagedCommitCount,
        commitSha: state.stagedCommitSha || '',
        features: state.stagedFeatures || [],
      },
      targetAppVersion: appVersion,
      pendingConfirm: true,
      lastUpdatedAt: new Date().toISOString(),
    };
    writeOtaState(nextState);
    console.log(`[OTA] Promoting staged OTA ${webVer} on launch.`);
    return {
      indexPath: path.join(nextState.activeDir, 'index.html'),
      source: 'ota',
      commitCount: nextState.activeCommitCount,
      commitSha: nextState.activeCommitSha,
      commitTimestamp: nextState.activeCommitTimestamp,
      webVersion: nextState.activeWebVersion,
      features: nextState.activeFeatures,
      pendingConfirm: true,
    };
  }

  // Case 3: Active OTA directory exists and has valid index.html
  if (hasValidIndexHtml(state.activeDir)) {
    return {
      indexPath: path.join(state.activeDir, 'index.html'),
      source: 'ota',
      commitCount: state.activeCommitCount,
      commitSha: state.activeCommitSha,
      commitTimestamp: state.activeCommitTimestamp,
      webVersion: state.activeWebVersion,
      features: state.activeFeatures,
      pendingConfirm: state.pendingConfirm,
    };
  }

  // Fallback to previousDir if valid
  if (hasValidIndexHtml(state.previousDir)) {
    const recoveredState: OtaState = {
      activeCommitCount: state.previousCommitCount ?? bundled.commitCount,
      activeCommitSha: state.previousCommitSha ?? bundled.commitSha,
      activeCommitTimestamp: state.previousCommitTimestamp ?? bundled.commitTimestamp,
      activeWebVersion:
        state.previousWebVersion ||
        formatWebVersion(
          appVersion,
          state.previousCommitCount ?? bundled.commitCount,
          state.previousCommitSha ?? bundled.commitSha
        ),
      activeFeatures: state.previousFeatures || bundled.features,
      activeDir: state.previousDir!,
      targetAppVersion: appVersion,
      pendingConfirm: false,
      lastUpdatedAt: new Date().toISOString(),
    };
    writeOtaState(recoveredState);
    return {
      indexPath: path.join(recoveredState.activeDir, 'index.html'),
      source: 'ota',
      commitCount: recoveredState.activeCommitCount,
      commitSha: recoveredState.activeCommitSha,
      commitTimestamp: recoveredState.activeCommitTimestamp,
      webVersion: recoveredState.activeWebVersion,
      features: recoveredState.activeFeatures,
      pendingConfirm: false,
    };
  }

  return bundledEntry;
}

export function getCurrentOtaInfo(): {
  appVersion: string;
  commitCount: number;
  commitSha: string;
  commitTimestamp: number;
  webVersion: string;
  features: OtaFeatureItem[];
  source: 'ota' | 'bundled';
  repoSlug: string;
  pendingConfirm: boolean;
  stagedCommitCount?: number;
  stagedCommitSha?: string;
  stagedWebVersion?: string;
  stagedHeadline?: string;
  stagedChangelog?: string;
  stagedFeatures?: OtaFeatureItem[];
  stagedSha256?: string;
} {
  const appVersion = app.getVersion();
  const bundled = getBundledGitMeta();
  const state = readOtaState();
  const repoSlug = getOtaRepoSlug();

  const useOta =
    state &&
    state.targetAppVersion === appVersion &&
    state.activeCommitCount >= bundled.commitCount &&
    hasValidIndexHtml(state.activeDir);

  if (useOta && state) {
    return {
      appVersion,
      commitCount: state.activeCommitCount,
      commitSha: state.activeCommitSha,
      commitTimestamp: state.activeCommitTimestamp,
      webVersion: state.activeWebVersion,
      features: state.activeFeatures.length ? state.activeFeatures : bundled.features,
      source: 'ota',
      repoSlug,
      pendingConfirm: state.pendingConfirm,
      stagedCommitCount: state.stagedCommitCount,
      stagedCommitSha: state.stagedCommitSha,
      stagedWebVersion: state.stagedWebVersion,
      stagedHeadline: state.stagedHeadline,
      stagedChangelog: state.stagedChangelog,
      stagedFeatures: state.stagedFeatures,
      stagedSha256: state.stagedSha256,
    };
  }

  return {
    appVersion,
    commitCount: bundled.commitCount,
    commitSha: bundled.commitSha,
    commitTimestamp: bundled.commitTimestamp,
    webVersion: formatWebVersion(appVersion, bundled.commitCount, bundled.commitSha),
    features: bundled.features,
    source: 'bundled',
    repoSlug,
    pendingConfirm: false,
    stagedCommitCount: state?.stagedCommitCount,
    stagedCommitSha: state?.stagedCommitSha,
    stagedWebVersion: state?.stagedWebVersion,
    stagedHeadline: state?.stagedHeadline,
    stagedChangelog: state?.stagedChangelog,
    stagedFeatures: state?.stagedFeatures,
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
  const bundled = getBundledGitMeta();
  const state = readOtaState();
  const failedDir = state?.activeDir;

  console.warn(`[OTA] Auto-Rollback triggered: ${reason}`);

  let targetEntry: ActiveWebEntry;
  if (state?.previousDir && state.previousDir !== failedDir && hasValidIndexHtml(state.previousDir)) {
    const recoveredState: OtaState = {
      activeCommitCount: state.previousCommitCount ?? bundled.commitCount,
      activeCommitSha: state.previousCommitSha ?? bundled.commitSha,
      activeCommitTimestamp: state.previousCommitTimestamp ?? bundled.commitTimestamp,
      activeWebVersion:
        state.previousWebVersion ||
        formatWebVersion(
          appVersion,
          state.previousCommitCount ?? bundled.commitCount,
          state.previousCommitSha ?? bundled.commitSha
        ),
      activeFeatures: state.previousFeatures || bundled.features,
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
      commitCount: recoveredState.activeCommitCount,
      commitSha: recoveredState.activeCommitSha,
      commitTimestamp: recoveredState.activeCommitTimestamp,
      webVersion: recoveredState.activeWebVersion,
      features: recoveredState.activeFeatures,
      pendingConfirm: false,
    };
  } else {
    clearAllOtaFiles();
    targetEntry = {
      indexPath: getBundledIndexPath(),
      source: 'bundled',
      commitCount: bundled.commitCount,
      commitSha: bundled.commitSha,
      commitTimestamp: bundled.commitTimestamp,
      webVersion: formatWebVersion(appVersion, bundled.commitCount, bundled.commitSha),
      features: bundled.features,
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
 * Disarms rollback timer, cleans old OTA folders, and returns & clears `justUpdatedInfo`.
 */
export function confirmBootHealthy(): {
  ok: boolean;
  source: 'ota' | 'bundled';
  webVersion: string;
  commitCount: number;
  commitSha: string;
  features: OtaFeatureItem[];
  justUpdatedInfo?: JustUpdatedInfo;
} {
  clearBootHealthTimer();
  const appVersion = app.getVersion();
  const bundled = getBundledGitMeta();
  const state = readOtaState();

  if (state && state.targetAppVersion === appVersion && hasValidIndexHtml(state.activeDir)) {
    const justUpdated = state.justUpdatedInfo;
    if (state.pendingConfirm || justUpdated) {
      const confirmed: OtaState = {
        ...state,
        pendingConfirm: false,
        justUpdatedInfo: undefined,
        lastUpdatedAt: new Date().toISOString(),
      };
      writeOtaState(confirmed);
      console.log(`[OTA] Boot health confirmed for ${confirmed.activeWebVersion}.`);
    }
    cleanupOldOtaDirs([state.activeDir, state.previousDir, state.stagedDir]);
    return {
      ok: true,
      source: 'ota',
      webVersion: state.activeWebVersion,
      commitCount: state.activeCommitCount,
      commitSha: state.activeCommitSha,
      features: state.activeFeatures.length ? state.activeFeatures : bundled.features,
      justUpdatedInfo: justUpdated,
    };
  }

  return {
    ok: true,
    source: 'bundled',
    webVersion: formatWebVersion(appVersion, bundled.commitCount, bundled.commitSha),
    commitCount: bundled.commitCount,
    commitSha: bundled.commitSha,
    features: bundled.features,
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
  | { status: 'repo-unreachable'; message: string; httpStatus?: number }
  | { status: 'offline'; message: string }
  | { status: 'error'; message: string };

function isValidManifestShape(data: unknown): data is OtaManifest {
  if (!data || typeof data !== 'object') return false;
  const m = data as Partial<OtaManifest>;
  return (
    typeof m.appVersion === 'string' &&
    typeof m.minAppVersion === 'string' &&
    typeof m.commitCount === 'number' &&
    Number.isFinite(m.commitCount) &&
    m.commitCount > 0 &&
    typeof m.commitSha === 'string' &&
    m.commitSha.trim().length >= 4 &&
    typeof m.webVersion === 'string' &&
    typeof m.zipUrl === 'string' &&
    isAllowedGitHubUrl(m.zipUrl) &&
    typeof m.sha256 === 'string' &&
    /^[a-fA-F0-9]{64}$/.test(m.sha256.trim())
  );
}

export async function fetchOtaManifest(repoSlug?: string): Promise<OtaManifestCheckResult> {
  const slug = (repoSlug || getOtaRepoSlug()).trim();
  if (!slug || !REPO_SLUG_REGEX.test(slug)) {
    return {
      status: 'repo-unreachable',
      message:
        'Chưa cấu hình kho GitHub phát hành gói OTA (OTA_RELEASE_REPO hoặc GITHUB_REPOSITORY).',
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

    if (res.status === 404 || res.status === 401 || res.status === 403) {
      return {
        status: 'repo-unreachable',
        httpStatus: res.status,
        message: `Không thể đọc gói cập nhật từ GitHub (${slug}). Nguyên nhân thường gặp: kho GitHub đang ở chế độ Riêng tư (Private) hoặc chưa chạy xong bản phát hành ota-latest.`,
      };
    }

    if (!res.ok) {
      return {
        status: 'error',
        message: `Không thể đọc chỉ mục cập nhật OTA từ GitHub (HTTP ${res.status}).`,
      };
    }

    const data: unknown = await res.json();
    if (!isValidManifestShape(data)) {
      return {
        status: 'error',
        message:
          'Tệp chỉ mục ota-manifest.json trên GitHub chưa đúng chuẩn mới (thiếu commitCount/commitSha hoặc mã SHA-256). Hãy đẩy commit mới để chạy lại workflow auto-ota-update.yml.',
      };
    }

    const cleanFeatures = sanitizeFeatures(data.features);
    const headline =
      typeof data.headline === 'string' && data.headline.trim()
        ? data.headline.trim().slice(0, 240)
        : cleanFeatures[0]?.title || `Cập nhật ${data.webVersion}`;

    return {
      status: 'ok',
      manifest: {
        ...data,
        commitSha: data.commitSha.trim().slice(0, 7),
        commitTimestamp:
          typeof data.commitTimestamp === 'number' && Number.isFinite(data.commitTimestamp)
            ? Math.floor(data.commitTimestamp)
            : 0,
        headline,
        features: cleanFeatures,
        sha256: data.sha256.trim().toLowerCase(),
        changelog: typeof data.changelog === 'string' ? data.changelog.slice(0, 4000) : '',
        zipFileName:
          typeof data.zipFileName === 'string' ? data.zipFileName : 'my-work-ota-bundle.zip',
        sizeBytes: typeof data.sizeBytes === 'number' && data.sizeBytes >= 0 ? data.sizeBytes : 0,
        releasedAt:
          typeof data.releasedAt === 'string' ? data.releasedAt : new Date().toISOString(),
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
        status: 'offline',
        message: 'Không có kết nối mạng tới GitHub. Sẽ tự động kiểm tra lại sau.',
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

    // Reject symlink entries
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
): Promise<{
  stagedDir: string;
  commitCount: number;
  commitSha: string;
  webVersion: string;
  sha256: string;
}> {
  if (!isAllowedGitHubUrl(manifest.zipUrl)) {
    throw new Error('URL tải gói OTA không nằm trên máy chủ GitHub hợp lệ.');
  }

  ensureOtaRoot();
  const root = getOtaRootDir();
  const revFolderName = `rev-${manifest.commitCount}-${manifest.commitSha}`;
  const tmpZipPath = path.join(root, `tmp-${revFolderName}-${Date.now()}.zip`);
  const tmpExtractDir = path.join(root, `tmp-extract-${revFolderName}-${Date.now()}`);
  const finalBuildDir = path.join(root, revFolderName);

  try {
    const res = await net.fetch(manifest.zipUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });

    if (!res.ok || !res.body) {
      throw new Error(`Tải gói cập nhật OTA thất bại (HTTP ${res.status}).`);
    }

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

    // Strict SHA-256 verification before extracting
    const actualSha256 = hasher.digest('hex').toLowerCase();
    if (!verifySha256Hex(actualSha256, manifest.sha256)) {
      throw new Error(
        'Kiểm tra toàn vẹn SHA-256 thất bại! Gói cập nhật đã được xóa an toàn.'
      );
    }

    onProgress?.({
      percent: 100,
      transferred,
      total: expectedTotal > 0 ? expectedTotal : transferred,
      bytesPerSecond: Math.round(transferred / Math.max(0.05, (Date.now() - startedAt) / 1000)),
    });

    extractZipSafely(tmpZipPath, tmpExtractDir);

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

    safeRemoveDir(finalBuildDir);
    if (sourceDir === tmpExtractDir) {
      fs.renameSync(tmpExtractDir, finalBuildDir);
    } else {
      fs.renameSync(sourceDir, finalBuildDir);
      safeRemoveDir(tmpExtractDir);
    }

    const appVersion = app.getVersion();
    const prevState = readOtaState();
    const bundled = getBundledGitMeta();
    const isSameApp = prevState && prevState.targetAppVersion === appVersion;
    const webVer =
      manifest.webVersion || formatWebVersion(appVersion, manifest.commitCount, manifest.commitSha);

    const stagedState: OtaState = {
      activeCommitCount: isSameApp ? prevState.activeCommitCount : bundled.commitCount,
      activeCommitSha: isSameApp ? prevState.activeCommitSha : bundled.commitSha,
      activeCommitTimestamp: isSameApp
        ? prevState.activeCommitTimestamp
        : bundled.commitTimestamp,
      activeWebVersion: isSameApp
        ? prevState.activeWebVersion
        : formatWebVersion(appVersion, bundled.commitCount, bundled.commitSha),
      activeFeatures: isSameApp ? prevState.activeFeatures : bundled.features,
      activeDir: isSameApp ? prevState.activeDir : '',
      previousDir: isSameApp ? prevState.previousDir : undefined,
      previousCommitCount: isSameApp ? prevState.previousCommitCount : undefined,
      previousCommitSha: isSameApp ? prevState.previousCommitSha : undefined,
      previousCommitTimestamp: isSameApp ? prevState.previousCommitTimestamp : undefined,
      previousWebVersion: isSameApp ? prevState.previousWebVersion : undefined,
      previousFeatures: isSameApp ? prevState.previousFeatures : undefined,
      stagedCommitCount: manifest.commitCount,
      stagedCommitSha: manifest.commitSha,
      stagedCommitTimestamp: manifest.commitTimestamp,
      stagedWebVersion: webVer,
      stagedDir: finalBuildDir,
      stagedHeadline: manifest.headline,
      stagedChangelog: manifest.changelog,
      stagedFeatures: manifest.features,
      stagedSha256: actualSha256,
      targetAppVersion: appVersion,
      pendingConfirm: prevState?.pendingConfirm ?? false,
      lastUpdatedAt: new Date().toISOString(),
    };

    writeOtaState(stagedState);

    return {
      stagedDir: finalBuildDir,
      commitCount: manifest.commitCount,
      commitSha: manifest.commitSha,
      webVersion: webVer,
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
 * Promotes the staged OTA bundle as active (pendingConfirm = true, records justUpdatedInfo),
 * reloads BrowserWindow directly into the new bundle without reinstalling .exe,
 * and arms the 8-second Auto-Rollback Guard.
 */
export async function applyStagedOtaNow(
  win: BrowserWindow | null,
  onRolledBack?: (entry: ActiveWebEntry, reason: string) => void
): Promise<{
  ok: boolean;
  error?: string;
  webVersion?: string;
  commitCount?: number;
  commitSha?: string;
}> {
  const appVersion = app.getVersion();
  const bundled = getBundledGitMeta();
  const state = readOtaState();

  if (!state?.stagedDir || !hasValidIndexHtml(state.stagedDir) || !state.stagedCommitCount) {
    return {
      ok: false,
      error: 'Không tìm thấy gói tính năng OTA đã tải sẵn để áp dụng.',
    };
  }

  const prevValidActive =
    state.targetAppVersion === appVersion && hasValidIndexHtml(state.activeDir);

  const webVer =
    state.stagedWebVersion ||
    formatWebVersion(appVersion, state.stagedCommitCount, state.stagedCommitSha);

  const promotedState: OtaState = {
    activeCommitCount: state.stagedCommitCount,
    activeCommitSha: state.stagedCommitSha || '',
    activeCommitTimestamp: state.stagedCommitTimestamp || 0,
    activeWebVersion: webVer,
    activeFeatures: state.stagedFeatures || [],
    activeDir: state.stagedDir,
    previousDir: prevValidActive ? state.activeDir : state.previousDir,
    previousCommitCount: prevValidActive
      ? state.activeCommitCount
      : state.previousCommitCount ?? bundled.commitCount,
    previousCommitSha: prevValidActive
      ? state.activeCommitSha
      : state.previousCommitSha ?? bundled.commitSha,
    previousCommitTimestamp: prevValidActive
      ? state.activeCommitTimestamp
      : state.previousCommitTimestamp ?? bundled.commitTimestamp,
    previousWebVersion: prevValidActive
      ? state.activeWebVersion
      : state.previousWebVersion ??
        formatWebVersion(appVersion, bundled.commitCount, bundled.commitSha),
    previousFeatures: prevValidActive
      ? state.activeFeatures
      : state.previousFeatures || bundled.features,
    justUpdatedInfo: {
      webVersion: webVer,
      headline: state.stagedHeadline || state.stagedFeatures?.[0]?.title || '',
      commitCount: state.stagedCommitCount,
      commitSha: state.stagedCommitSha || '',
      features: state.stagedFeatures || [],
    },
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
    commitCount: promotedState.activeCommitCount,
    commitSha: promotedState.activeCommitSha,
  };
}

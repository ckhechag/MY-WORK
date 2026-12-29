import { app, BrowserWindow, ipcMain } from 'electron';
import { autoUpdater, UpdateInfo, ProgressInfo } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import {
  ActiveWebEntry,
  OtaManifest,
  applyStagedOtaNow,
  clearBootHealthTimer,
  confirmBootHealthy,
  downloadAndStageOtaBundle,
  fetchOtaManifest,
  getCurrentOtaInfo,
  getGitHubRepoSlug,
  semverGte,
} from './otaUpdater';

export type UpdaterStatusState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'ota-available'
  | 'ota-downloading'
  | 'ota-ready'
  | 'rolled-back'
  | 'error';

export interface UpdaterStatusPayload {
  state: UpdaterStatusState;
  kind?: 'ota' | 'exe';
  currentVersion: string;
  currentWebVersion?: string;
  currentBuildNumber?: number;
  source?: 'ota' | 'bundled';
  version?: string;
  webVersion?: string;
  buildNumber?: number;
  commitSha?: string;
  sha256?: string;
  sizeBytes?: number;
  releaseNotes?: string;
  releaseDate?: string;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  message?: string;
  releasesUrl?: string;
  repoSlug?: string;
}

const THIRTY_MINUTES_MS = 30 * 60 * 1000;
const INITIAL_DELAY_MS = 4_000;

interface UpdaterPrefs {
  autoDownload: boolean;
}

function getPrefsPath(): string {
  return path.join(app.getPath('userData'), 'updater-prefs.json');
}

function readPrefs(): UpdaterPrefs {
  try {
    const raw = fs.readFileSync(getPrefsPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<UpdaterPrefs>;
    return { autoDownload: parsed.autoDownload !== false };
  } catch {
    // Enabled by default for seamless background OTA hot-updates
    return { autoDownload: true };
  }
}

function writePrefs(prefs: UpdaterPrefs): void {
  try {
    fs.writeFileSync(getPrefsPath(), JSON.stringify(prefs, null, 2), 'utf-8');
  } catch {
    // ignore disk errors
  }
}

export function getGitHubReleasesUrl(): string {
  const slug = getGitHubRepoSlug();
  if (slug) {
    return `https://github.com/${slug}/releases`;
  }
  return 'https://github.com';
}

function formatReleaseNotes(notes: UpdateInfo['releaseNotes']): string {
  if (!notes) return '';
  if (typeof notes === 'string') return notes;
  if (Array.isArray(notes)) {
    return notes
      .map((entry) => (typeof entry === 'string' ? entry : `${entry.version}: ${entry.note || ''}`))
      .join('\n\n');
  }
  return '';
}

function isNoReleaseFoundError(rawMessage: string): boolean {
  const lower = rawMessage.toLowerCase();
  return (
    lower.includes('404') ||
    lower.includes('cannot find latest.yml') ||
    lower.includes('no published versions on github') ||
    lower.includes('releases/latest/download/latest.yml') ||
    lower.includes('unable to find latest version')
  );
}

function formatFriendlyUpdaterError(rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('err_internet_disconnected') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('err_network') ||
    lower.includes('fetch failed')
  ) {
    return 'Không thể kết nối tới máy chủ GitHub. Vui lòng kiểm tra kết nối mạng và thử lại.';
  }
  return 'Chưa thể kiểm tra bản cập nhật lúc này. Bạn có thể thử lại sau hoặc mở trang GitHub Releases.';
}

function withCurrentMeta(payload: UpdaterStatusPayload): UpdaterStatusPayload {
  const info = getCurrentOtaInfo();
  return {
    ...payload,
    currentVersion: info.appVersion,
    currentWebVersion: info.webVersion,
    currentBuildNumber: info.buildNumber,
    source: info.source,
    repoSlug: info.repoSlug || payload.repoSlug,
    releasesUrl: payload.releasesUrl || getGitHubReleasesUrl(),
  };
}

let currentWindowGetter: (() => BrowserWindow | null) | null = null;
let lastStatus: UpdaterStatusPayload = {
  state: 'idle',
  currentVersion: '1.0.0',
  releasesUrl: 'https://github.com',
};
let pendingOtaManifest: OtaManifest | null = null;
let isCheckingOrDownloadingOta = false;
let periodicTimer: NodeJS.Timeout | null = null;
let initialTimer: NodeJS.Timeout | null = null;
let initialized = false;

function broadcast(payload: UpdaterStatusPayload): void {
  const enriched = withCurrentMeta(payload);
  lastStatus = enriched;
  const win = currentWindowGetter?.();
  if (win && !win.isDestroyed()) {
    win.webContents.send('updater:status', enriched);
  }
}

export function notifyOtaRolledBack(entry: ActiveWebEntry, reason: string): void {
  broadcast({
    state: 'rolled-back',
    kind: 'ota',
    currentVersion: app.getVersion(),
    currentWebVersion: entry.webVersion,
    currentBuildNumber: entry.buildNumber,
    source: entry.source,
    message: `Đã tự động khôi phục về ${entry.webVersion} để tránh lỗi khởi chạy (${reason}).`,
  });
}

async function runOtaDownload(manifest: OtaManifest): Promise<UpdaterStatusPayload> {
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();

  broadcast({
    state: 'ota-downloading',
    kind: 'ota',
    currentVersion,
    version: manifest.appVersion,
    webVersion: manifest.webVersion,
    buildNumber: manifest.buildNumber,
    commitSha: manifest.commitSha,
    sha256: manifest.sha256,
    sizeBytes: manifest.sizeBytes,
    releaseNotes: manifest.changelog,
    releaseDate: manifest.releasedAt,
    percent: 0,
    transferred: 0,
    total: manifest.sizeBytes,
    releasesUrl,
    message: `Đang tải ngầm tính năng mới ${manifest.webVersion}...`,
  });

  try {
    const staged = await downloadAndStageOtaBundle(manifest, (progress) => {
      broadcast({
        state: 'ota-downloading',
        kind: 'ota',
        currentVersion,
        version: manifest.appVersion,
        webVersion: manifest.webVersion,
        buildNumber: manifest.buildNumber,
        commitSha: manifest.commitSha,
        sha256: manifest.sha256,
        sizeBytes: manifest.sizeBytes,
        releaseNotes: manifest.changelog,
        releaseDate: manifest.releasedAt,
        percent: progress.percent,
        bytesPerSecond: progress.bytesPerSecond,
        transferred: progress.transferred,
        total: progress.total,
        releasesUrl,
        message: `Đang tải ngầm tính năng mới (${progress.percent}%)...`,
      });
    });

    pendingOtaManifest = manifest;
    const readyPayload: UpdaterStatusPayload = {
      state: 'ota-ready',
      kind: 'ota',
      currentVersion,
      version: manifest.appVersion,
      webVersion: staged.webVersion,
      buildNumber: staged.buildNumber,
      commitSha: manifest.commitSha,
      sha256: staged.sha256,
      sizeBytes: manifest.sizeBytes,
      releaseNotes: manifest.changelog,
      releaseDate: manifest.releasedAt,
      percent: 100,
      releasesUrl,
      message: `Đã tải xong tính năng mới ${staged.webVersion}! Bấm "Áp dụng ngay" (2 giây, không cần cài lại).`,
    };
    broadcast(readyPayload);
    return readyPayload;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể tải gói tính năng mới OTA.';
    const errorPayload: UpdaterStatusPayload = {
      state: 'error',
      kind: 'ota',
      currentVersion,
      version: manifest.appVersion,
      webVersion: manifest.webVersion,
      buildNumber: manifest.buildNumber,
      releasesUrl,
      message: msg,
    };
    broadcast(errorPayload);
    return errorPayload;
  }
}

async function runCoreExeUpdateCheck(): Promise<UpdaterStatusPayload> {
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();
  try {
    await autoUpdater.checkForUpdates();
    return lastStatus;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const info = getCurrentOtaInfo();
    const payload: UpdaterStatusPayload = isNoReleaseFoundError(rawMsg)
      ? {
          state: 'not-available',
          currentVersion,
          version: currentVersion,
          webVersion: info.webVersion,
          releasesUrl,
          message: `MY WORK đang ở bản tính năng mới nhất (${info.webVersion}).`,
        }
      : {
          state: 'error',
          kind: 'exe',
          currentVersion,
          releasesUrl,
          message: formatFriendlyUpdaterError(rawMsg),
        };
    broadcast(payload);
    return payload;
  }
}

export async function triggerCheckForUpdates(): Promise<UpdaterStatusPayload> {
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();
  const info = getCurrentOtaInfo();

  if (isCheckingOrDownloadingOta) {
    return lastStatus;
  }

  if (!app.isPackaged) {
    // In dev mode, still test-fetch ota-manifest cleanly for developer visibility without applying
    const devPayload: UpdaterStatusPayload = {
      state: 'not-available',
      currentVersion,
      currentWebVersion: info.webVersion,
      currentBuildNumber: info.buildNumber,
      source: info.source,
      version: currentVersion,
      webVersion: info.webVersion,
      releasesUrl,
      repoSlug: info.repoSlug,
      message: `Đang chạy chế độ phát triển (dev). Cập nhật nóng OTA tự động kích hoạt trên bản cài đặt .exe.`,
    };
    broadcast(devPayload);
    return devPayload;
  }

  isCheckingOrDownloadingOta = true;
  try {
    broadcast({
      state: 'checking',
      currentVersion,
      releasesUrl,
      message: 'Đang kiểm tra tính năng mới (OTA) từ GitHub...',
    });

    // Tier 1: Fast OTA Hot-Update manifest check via Electron net.fetch (no CORS)
    const manifestResult = await fetchOtaManifest(info.repoSlug);

    if (manifestResult.status === 'ok') {
      const manifest = manifestResult.manifest;

      // Case B: Newer core Electron installer required (appVersion < minAppVersion)
      if (!semverGte(currentVersion, manifest.minAppVersion)) {
        pendingOtaManifest = null;
        broadcast({
          state: 'checking',
          kind: 'exe',
          currentVersion,
          releasesUrl,
          message: `Phát hiện bản cập nhật lõi mới (yêu cầu MY WORK v${manifest.minAppVersion}). Đang kiểm tra bộ cài...`,
        });
        return await runCoreExeUpdateCheck();
      }

      // Case A: Compatible OTA feature bundle is newer than active build
      if (manifest.buildNumber > info.buildNumber) {
        pendingOtaManifest = manifest;

        // Already downloaded & staged earlier -> prompt immediately
        if (info.stagedBuildNumber === manifest.buildNumber && info.stagedWebVersion) {
          const readyPayload: UpdaterStatusPayload = {
            state: 'ota-ready',
            kind: 'ota',
            currentVersion,
            version: manifest.appVersion,
            webVersion: info.stagedWebVersion,
            buildNumber: manifest.buildNumber,
            commitSha: manifest.commitSha,
            sha256: info.stagedSha256 || manifest.sha256,
            sizeBytes: manifest.sizeBytes,
            releaseNotes: info.stagedChangelog || manifest.changelog,
            releaseDate: manifest.releasedAt,
            percent: 100,
            releasesUrl,
            message: `Đã tải xong tính năng mới ${info.stagedWebVersion}! Bấm "Áp dụng ngay" (2 giây, không cần cài lại).`,
          };
          broadcast(readyPayload);
          return readyPayload;
        }

        const availablePayload: UpdaterStatusPayload = {
          state: 'ota-available',
          kind: 'ota',
          currentVersion,
          version: manifest.appVersion,
          webVersion: manifest.webVersion,
          buildNumber: manifest.buildNumber,
          commitSha: manifest.commitSha,
          sha256: manifest.sha256,
          sizeBytes: manifest.sizeBytes,
          releaseNotes: manifest.changelog,
          releaseDate: manifest.releasedAt,
          releasesUrl,
          message: `Có tính năng mới ${manifest.webVersion} (không cần cài lại .exe).`,
        };
        broadcast(availablePayload);

        if (readPrefs().autoDownload) {
          return await runOtaDownload(manifest);
        }
        return availablePayload;
      }

      // Case C: Feature bundle is up-to-date. Check if a newer .exe major/minor version exists.
      if (!semverGte(currentVersion, manifest.appVersion)) {
        return await runCoreExeUpdateCheck();
      }

      const upToDatePayload: UpdaterStatusPayload = {
        state: 'not-available',
        kind: 'ota',
        currentVersion,
        version: manifest.appVersion,
        webVersion: info.webVersion,
        buildNumber: info.buildNumber,
        commitSha: manifest.commitSha,
        releaseNotes: manifest.changelog,
        releaseDate: manifest.releasedAt,
        releasesUrl,
        message: `MY WORK đang ở bản tính năng mới nhất (${info.webVersion}).`,
      };
      broadcast(upToDatePayload);
      return upToDatePayload;
    }

    // No `ota-latest` tag published yet -> fallback cleanly to Tier 2 electron-updater without scary 404
    if (manifestResult.status === 'not-found') {
      return await runCoreExeUpdateCheck();
    }

    const errPayload: UpdaterStatusPayload = {
      state: 'error',
      kind: 'ota',
      currentVersion,
      releasesUrl,
      message: manifestResult.message,
    };
    broadcast(errPayload);
    return errPayload;
  } finally {
    isCheckingOrDownloadingOta = false;
  }
}

export function setupAutoUpdater(getMainWindow: () => BrowserWindow | null): void {
  currentWindowGetter = getMainWindow;
  if (initialized) return;
  initialized = true;

  const prefs = readPrefs();
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();
  const info = getCurrentOtaInfo();

  lastStatus = {
    state: 'idle',
    currentVersion,
    currentWebVersion: info.webVersion,
    currentBuildNumber: info.buildNumber,
    source: info.source,
    releasesUrl,
    repoSlug: info.repoSlug,
  };

  autoUpdater.autoDownload = prefs.autoDownload;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    broadcast({
      state: 'checking',
      kind: 'exe',
      currentVersion,
      releasesUrl,
      message: 'Đang kiểm tra bản nâng cấp lõi (.exe) từ GitHub...',
    });
  });

  autoUpdater.on('update-available', (updateInfo: UpdateInfo) => {
    broadcast({
      state: 'available',
      kind: 'exe',
      currentVersion,
      version: updateInfo.version,
      releaseNotes: formatReleaseNotes(updateInfo.releaseNotes),
      releaseDate: updateInfo.releaseDate,
      releasesUrl,
      message: `Phát hiện phiên bản lõi mới v${updateInfo.version}.`,
    });
  });

  autoUpdater.on('update-not-available', () => {
    const latestInfo = getCurrentOtaInfo();
    broadcast({
      state: 'not-available',
      currentVersion,
      version: currentVersion,
      webVersion: latestInfo.webVersion,
      buildNumber: latestInfo.buildNumber,
      releasesUrl,
      message: `MY WORK đang ở bản tính năng mới nhất (${latestInfo.webVersion}).`,
    });
  });

  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    broadcast({
      state: 'downloading',
      kind: 'exe',
      currentVersion,
      version: lastStatus.version,
      releaseNotes: lastStatus.releaseNotes,
      releaseDate: lastStatus.releaseDate,
      percent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
      releasesUrl,
      message: `Đang tải bản cập nhật lõi (${Math.round(progress.percent)}%)...`,
    });
  });

  autoUpdater.on('update-downloaded', (updateInfo: UpdateInfo) => {
    broadcast({
      state: 'downloaded',
      kind: 'exe',
      currentVersion,
      version: updateInfo.version,
      releaseNotes: formatReleaseNotes(updateInfo.releaseNotes),
      releaseDate: updateInfo.releaseDate,
      percent: 100,
      releasesUrl,
      message: `Đã tải xong bản lõi v${updateInfo.version}. Bấm để cập nhật im lặng & tự mở lại!`,
    });
  });

  autoUpdater.on('error', (error: Error) => {
    const rawMsg = error?.message || '';
    const latestInfo = getCurrentOtaInfo();
    const payload: UpdaterStatusPayload = isNoReleaseFoundError(rawMsg)
      ? {
          state: 'not-available',
          currentVersion,
          version: currentVersion,
          webVersion: latestInfo.webVersion,
          releasesUrl,
          message: `MY WORK đang ở bản tính năng mới nhất (${latestInfo.webVersion}).`,
        }
      : {
          state: 'error',
          kind: 'exe',
          currentVersion,
          releasesUrl,
          message: formatFriendlyUpdaterError(rawMsg),
        };
    broadcast(payload);
  });

  // Register IPC Handlers
  ipcMain.handle('updater:get-app-version', () => app.getVersion());
  ipcMain.handle('updater:get-releases-url', () => getGitHubReleasesUrl());
  ipcMain.handle('updater:get-ota-info', () => getCurrentOtaInfo());
  ipcMain.handle('updater:check', () => triggerCheckForUpdates());

  ipcMain.handle('updater:download', async () => {
    if (!app.isPackaged) return;
    if (pendingOtaManifest && lastStatus.kind === 'ota') {
      await runOtaDownload(pendingOtaManifest);
      return;
    }
    await autoUpdater.downloadUpdate();
  });

  ipcMain.handle('updater:apply-ota-now', async () => {
    const win = currentWindowGetter?.() || null;
    return await applyStagedOtaNow(win, (entry, reason) => {
      notifyOtaRolledBack(entry, reason);
    });
  });

  ipcMain.handle('updater:confirm-boot-healthy', () => {
    const res = confirmBootHealthy();
    if (lastStatus.state !== 'ota-ready' && lastStatus.state !== 'ota-downloading') {
      lastStatus = withCurrentMeta(lastStatus);
    }
    return res;
  });

  ipcMain.handle('updater:quit-and-install', () => {
    if (!app.isPackaged) return;
    // Silent in-place update: isSilent = true, isForceRunAfter = true
    autoUpdater.quitAndInstall(true, true);
  });

  ipcMain.handle('updater:get-auto-download', () => readPrefs().autoDownload);
  ipcMain.handle('updater:set-auto-download', (_evt, enabled: boolean) => {
    const next = { autoDownload: Boolean(enabled) };
    writePrefs(next);
    autoUpdater.autoDownload = next.autoDownload;
    return next.autoDownload;
  });

  // Automatic check 4 seconds after boot (packaged builds only) + every 30 minutes
  if (app.isPackaged) {
    initialTimer = setTimeout(() => {
      void triggerCheckForUpdates();
    }, INITIAL_DELAY_MS);
    initialTimer.unref?.();

    if (periodicTimer) clearInterval(periodicTimer);
    periodicTimer = setInterval(() => {
      void triggerCheckForUpdates();
    }, THIRTY_MINUTES_MS);
    periodicTimer.unref?.();
  }
}

export function disposeAutoUpdater(): void {
  clearBootHealthTimer();
  if (initialTimer) {
    clearTimeout(initialTimer);
    initialTimer = null;
  }
  if (periodicTimer) {
    clearInterval(periodicTimer);
    periodicTimer = null;
  }
}

import { app, BrowserWindow, ipcMain } from 'electron';
import { autoUpdater, UpdateInfo, ProgressInfo } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import {
  ActiveWebEntry,
  JustUpdatedInfo,
  OtaFeatureItem,
  OtaManifest,
  applyStagedOtaNow,
  clearBootHealthTimer,
  confirmBootHealthy,
  downloadAndStageOtaBundle,
  fetchOtaManifest,
  getCurrentOtaInfo,
  getOtaRepoSlug,
  isManifestNewer,
  semverGte,
} from './otaUpdater';

export type UpdaterStatusState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'ota-available'
  | 'ota-downloading'
  | 'ota-ready-auto-apply'
  | 'repo-unreachable'
  | 'offline'
  | 'rolled-back'
  | 'error';

export interface UpdaterStatusPayload {
  state: UpdaterStatusState;
  kind?: 'ota' | 'exe';
  currentVersion: string;
  currentWebVersion?: string;
  currentCommitCount?: number;
  currentCommitSha?: string;
  source?: 'ota' | 'bundled';
  version?: string;
  webVersion?: string;
  commitCount?: number;
  commitSha?: string;
  commitTimestamp?: number;
  headline?: string;
  features?: OtaFeatureItem[];
  autoApplySeconds?: number;
  checkedAt?: string;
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
  justUpdatedInfo?: JustUpdatedInfo;
}

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const INITIAL_DELAY_MS = 3_000;
const AUTO_APPLY_COUNTDOWN_SECONDS = 4;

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
    // Enabled by default: auto-check, auto-download, and auto-apply after 4s countdown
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
  const slug = getOtaRepoSlug();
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

function isRepoUnreachableError(rawMessage: string): boolean {
  const lower = rawMessage.toLowerCase();
  return (
    lower.includes('404') ||
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('cannot find latest.yml') ||
    lower.includes('no published versions on github') ||
    lower.includes('releases/latest/download/latest.yml') ||
    lower.includes('unable to find latest version')
  );
}

function isOfflineError(rawMessage: string): boolean {
  const lower = rawMessage.toLowerCase();
  return (
    lower.includes('err_internet_disconnected') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('err_network') ||
    lower.includes('fetch failed')
  );
}

function withCurrentMeta(payload: UpdaterStatusPayload): UpdaterStatusPayload {
  const info = getCurrentOtaInfo();
  return {
    ...payload,
    currentVersion: info.appVersion,
    currentWebVersion: info.webVersion,
    currentCommitCount: info.commitCount,
    currentCommitSha: info.commitSha,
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
    currentCommitCount: entry.commitCount,
    currentCommitSha: entry.commitSha,
    source: entry.source,
    features: entry.features,
    message: `Đã tự động khôi phục về ${entry.webVersion} để tránh lỗi khởi chạy (${reason}).`,
  });
}

async function runOtaDownload(
  manifest: OtaManifest,
  autoApplyEnabled: boolean
): Promise<UpdaterStatusPayload> {
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();

  broadcast({
    state: 'ota-downloading',
    kind: 'ota',
    currentVersion,
    version: manifest.appVersion,
    webVersion: manifest.webVersion,
    commitCount: manifest.commitCount,
    commitSha: manifest.commitSha,
    commitTimestamp: manifest.commitTimestamp,
    headline: manifest.headline,
    features: manifest.features,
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
        commitCount: manifest.commitCount,
        commitSha: manifest.commitSha,
        commitTimestamp: manifest.commitTimestamp,
        headline: manifest.headline,
        features: manifest.features,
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
      state: 'ota-ready-auto-apply',
      kind: 'ota',
      currentVersion,
      version: manifest.appVersion,
      webVersion: staged.webVersion,
      commitCount: staged.commitCount,
      commitSha: staged.commitSha,
      commitTimestamp: manifest.commitTimestamp,
      headline: manifest.headline,
      features: manifest.features,
      autoApplySeconds: autoApplyEnabled ? AUTO_APPLY_COUNTDOWN_SECONDS : 0,
      sha256: staged.sha256,
      sizeBytes: manifest.sizeBytes,
      releaseNotes: manifest.changelog,
      releaseDate: manifest.releasedAt,
      percent: 100,
      checkedAt: new Date().toISOString(),
      releasesUrl,
      message: autoApplyEnabled
        ? `Đã tải xong tính năng mới — Tự động áp dụng sau ${AUTO_APPLY_COUNTDOWN_SECONDS} giây...`
        : `Đã tải xong tính năng mới ${staged.webVersion}! Bấm "Áp dụng ngay" để kích hoạt.`,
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
      commitCount: manifest.commitCount,
      commitSha: manifest.commitSha,
      features: manifest.features,
      releasesUrl,
      checkedAt: new Date().toISOString(),
      message: msg,
    };
    broadcast(errorPayload);
    return errorPayload;
  }
}

async function runCoreExeUpdateCheck(
  fallbackFeatures: OtaFeatureItem[] = []
): Promise<UpdaterStatusPayload> {
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();
  const slug = getOtaRepoSlug();
  try {
    await autoUpdater.checkForUpdates();
    return lastStatus;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const checkedAt = new Date().toISOString();
    const payload: UpdaterStatusPayload = isRepoUnreachableError(rawMsg)
      ? {
          state: 'repo-unreachable',
          currentVersion,
          repoSlug: slug,
          releasesUrl,
          checkedAt,
          features: fallbackFeatures,
          message: `Không thể đọc gói cập nhật từ GitHub (${slug || 'chưa cấu hình'}). Nguyên nhân thường gặp: kho GitHub đang ở chế độ Riêng tư (Private) hoặc chưa chạy xong bản phát hành ota-latest.`,
        }
      : isOfflineError(rawMsg)
      ? {
          state: 'offline',
          currentVersion,
          repoSlug: slug,
          releasesUrl,
          checkedAt,
          message: 'Không có kết nối mạng tới GitHub. Sẽ tự động kiểm tra lại sau.',
        }
      : {
          state: 'error',
          kind: 'exe',
          currentVersion,
          repoSlug: slug,
          releasesUrl,
          checkedAt,
          message: 'Chưa thể kiểm tra bản nâng cấp lõi lúc này. Bạn có thể thử lại sau hoặc mở trang GitHub Releases.',
        };
    broadcast(payload);
    return payload;
  }
}

export async function triggerCheckForUpdates(): Promise<UpdaterStatusPayload> {
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();
  const info = getCurrentOtaInfo();
  const checkedAt = new Date().toISOString();

  if (isCheckingOrDownloadingOta) {
    return lastStatus;
  }

  if (!app.isPackaged) {
    const devPayload: UpdaterStatusPayload = {
      state: 'up-to-date',
      currentVersion,
      currentWebVersion: info.webVersion,
      currentCommitCount: info.commitCount,
      currentCommitSha: info.commitSha,
      source: info.source,
      version: currentVersion,
      webVersion: info.webVersion,
      commitCount: info.commitCount,
      commitSha: info.commitSha,
      features: info.features,
      checkedAt,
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
      features: info.features,
      releasesUrl,
      message: 'Đang kiểm tra tính năng mới từ GitHub (không dùng cache)...',
    });

    const manifestResult = await fetchOtaManifest(info.repoSlug);

    if (manifestResult.status === 'ok') {
      const manifest = manifestResult.manifest;

      // Case B: Core Electron installer upgrade required (appVersion < minAppVersion)
      if (!semverGte(currentVersion, manifest.minAppVersion)) {
        pendingOtaManifest = null;
        broadcast({
          state: 'checking',
          kind: 'exe',
          currentVersion,
          headline: manifest.headline,
          features: manifest.features,
          releasesUrl,
          message: `Phát hiện bản cập nhật lõi mới (yêu cầu MY WORK v${manifest.minAppVersion}). Đang kiểm tra bộ cài...`,
        });
        return await runCoreExeUpdateCheck(manifest.features);
      }

      // Case A: Exact unified Git revision comparison (commitSha differs & commitCount/timestamp newer)
      const hasUpdate = isManifestNewer(
        {
          commitCount: manifest.commitCount,
          commitSha: manifest.commitSha,
          commitTimestamp: manifest.commitTimestamp,
        },
        {
          commitCount: info.commitCount,
          commitSha: info.commitSha,
          commitTimestamp: info.commitTimestamp,
        }
      );

      if (hasUpdate) {
        pendingOtaManifest = manifest;
        const autoEnabled = readPrefs().autoDownload;

        // Already staged from an earlier check -> jump straight to ready / auto-apply
        if (
          info.stagedCommitCount === manifest.commitCount &&
          info.stagedCommitSha === manifest.commitSha &&
          info.stagedWebVersion
        ) {
          const readyPayload: UpdaterStatusPayload = {
            state: 'ota-ready-auto-apply',
            kind: 'ota',
            currentVersion,
            version: manifest.appVersion,
            webVersion: info.stagedWebVersion,
            commitCount: manifest.commitCount,
            commitSha: manifest.commitSha,
            commitTimestamp: manifest.commitTimestamp,
            headline: info.stagedHeadline || manifest.headline,
            features: info.stagedFeatures?.length ? info.stagedFeatures : manifest.features,
            autoApplySeconds: autoEnabled ? AUTO_APPLY_COUNTDOWN_SECONDS : 0,
            sha256: info.stagedSha256 || manifest.sha256,
            sizeBytes: manifest.sizeBytes,
            releaseNotes: info.stagedChangelog || manifest.changelog,
            releaseDate: manifest.releasedAt,
            percent: 100,
            checkedAt,
            releasesUrl,
            message: autoEnabled
              ? `Đã tải xong tính năng mới — Tự động áp dụng sau ${AUTO_APPLY_COUNTDOWN_SECONDS} giây...`
              : `Đã tải xong tính năng mới ${info.stagedWebVersion}! Bấm "Áp dụng ngay" để kích hoạt.`,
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
          commitCount: manifest.commitCount,
          commitSha: manifest.commitSha,
          commitTimestamp: manifest.commitTimestamp,
          headline: manifest.headline,
          features: manifest.features,
          sha256: manifest.sha256,
          sizeBytes: manifest.sizeBytes,
          releaseNotes: manifest.changelog,
          releaseDate: manifest.releasedAt,
          checkedAt,
          releasesUrl,
          message: `Có tính năng mới ${manifest.webVersion} (không cần cài lại .exe).`,
        };
        broadcast(availablePayload);

        if (autoEnabled) {
          return await runOtaDownload(manifest, true);
        }
        return availablePayload;
      }

      // Case C: Feature bundle is identical or older than current.
      // Check core installer only if manifest.appVersion is strictly higher than currentVersion.
      if (!semverGte(currentVersion, manifest.appVersion)) {
        return await runCoreExeUpdateCheck(manifest.features);
      }

      const upToDatePayload: UpdaterStatusPayload = {
        state: 'up-to-date',
        kind: 'ota',
        currentVersion,
        version: manifest.appVersion,
        webVersion: info.webVersion,
        commitCount: info.commitCount,
        commitSha: info.commitSha,
        commitTimestamp: manifest.commitTimestamp,
        headline: manifest.headline,
        features: manifest.features.length ? manifest.features : info.features,
        releaseNotes: manifest.changelog,
        releaseDate: manifest.releasedAt,
        checkedAt,
        releasesUrl,
        message: `MY WORK đã cập nhật đầy đủ tính năng mới nhất (${info.webVersion}).`,
      };
      broadcast(upToDatePayload);
      return upToDatePayload;
    }

    // Honest reporting — NEVER mask 404/401/403 of a Private repo as "up-to-date"
    if (manifestResult.status === 'repo-unreachable') {
      const unreachablePayload: UpdaterStatusPayload = {
        state: 'repo-unreachable',
        kind: 'ota',
        currentVersion,
        features: info.features,
        repoSlug: info.repoSlug,
        releasesUrl,
        checkedAt,
        message: manifestResult.message,
      };
      broadcast(unreachablePayload);
      return unreachablePayload;
    }

    if (manifestResult.status === 'offline') {
      const offlinePayload: UpdaterStatusPayload = {
        state: 'offline',
        kind: 'ota',
        currentVersion,
        features: info.features,
        repoSlug: info.repoSlug,
        releasesUrl,
        checkedAt,
        message: manifestResult.message,
      };
      broadcast(offlinePayload);
      return offlinePayload;
    }

    const errPayload: UpdaterStatusPayload = {
      state: 'error',
      kind: 'ota',
      currentVersion,
      features: info.features,
      releasesUrl,
      checkedAt,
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
    currentCommitCount: info.commitCount,
    currentCommitSha: info.commitSha,
    source: info.source,
    features: info.features,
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
      features: lastStatus.features,
      checkedAt: new Date().toISOString(),
      releasesUrl,
      message: `Phát hiện phiên bản lõi mới v${updateInfo.version}.`,
    });
  });

  autoUpdater.on('update-not-available', () => {
    const latestInfo = getCurrentOtaInfo();
    broadcast({
      state: 'up-to-date',
      currentVersion,
      version: currentVersion,
      webVersion: latestInfo.webVersion,
      commitCount: latestInfo.commitCount,
      commitSha: latestInfo.commitSha,
      features: latestInfo.features,
      checkedAt: new Date().toISOString(),
      releasesUrl,
      message: `MY WORK đã cập nhật đầy đủ tính năng mới nhất (${latestInfo.webVersion}).`,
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
      features: lastStatus.features,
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
      features: lastStatus.features,
      percent: 100,
      checkedAt: new Date().toISOString(),
      releasesUrl,
      message: `Đã tải xong bản lõi v${updateInfo.version}. Bấm để cập nhật im lặng & tự mở lại!`,
    });
  });

  autoUpdater.on('error', (error: Error) => {
    const rawMsg = error?.message || '';
    const slug = getOtaRepoSlug();
    const checkedAt = new Date().toISOString();
    const payload: UpdaterStatusPayload = isRepoUnreachableError(rawMsg)
      ? {
          state: 'repo-unreachable',
          kind: 'exe',
          currentVersion,
          repoSlug: slug,
          releasesUrl,
          checkedAt,
          message: `Không thể đọc bản phát hành từ GitHub (${slug || 'chưa cấu hình'}). Nguyên nhân thường gặp: kho GitHub đang ở chế độ Riêng tư (Private) hoặc chưa có Release công khai.`,
        }
      : isOfflineError(rawMsg)
      ? {
          state: 'offline',
          kind: 'exe',
          currentVersion,
          repoSlug: slug,
          releasesUrl,
          checkedAt,
          message: 'Không có kết nối mạng tới GitHub. Sẽ tự động kiểm tra lại sau.',
        }
      : {
          state: 'error',
          kind: 'exe',
          currentVersion,
          releasesUrl,
          checkedAt,
          message: 'Chưa thể kiểm tra bản cập nhật lúc này. Bạn có thể thử lại sau hoặc mở trang GitHub Releases.',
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
      await runOtaDownload(pendingOtaManifest, readPrefs().autoDownload);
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
    if (res.justUpdatedInfo) {
      lastStatus = withCurrentMeta({
        state: 'up-to-date',
        kind: 'ota',
        currentVersion: app.getVersion(),
        version: app.getVersion(),
        webVersion: res.webVersion,
        commitCount: res.commitCount,
        commitSha: res.commitSha,
        features: res.features,
        justUpdatedInfo: res.justUpdatedInfo,
        checkedAt: new Date().toISOString(),
        message: `MY WORK đã tự động cập nhật lên ${res.webVersion}!`,
      });
    } else if (lastStatus.state !== 'ota-ready-auto-apply' && lastStatus.state !== 'ota-downloading') {
      lastStatus = withCurrentMeta(lastStatus);
    }
    return res;
  });

  ipcMain.handle('updater:quit-and-install', () => {
    if (!app.isPackaged) return;
    autoUpdater.quitAndInstall(true, true);
  });

  ipcMain.handle('updater:get-auto-download', () => readPrefs().autoDownload);
  ipcMain.handle('updater:set-auto-download', (_evt, enabled: boolean) => {
    const next = { autoDownload: Boolean(enabled) };
    writePrefs(next);
    autoUpdater.autoDownload = next.autoDownload;
    return next.autoDownload;
  });

  // Automatic check 3 seconds after boot (packaged builds only) + every 15 minutes
  if (app.isPackaged) {
    initialTimer = setTimeout(() => {
      void triggerCheckForUpdates();
    }, INITIAL_DELAY_MS);
    initialTimer.unref?.();

    if (periodicTimer) clearInterval(periodicTimer);
    periodicTimer = setInterval(() => {
      void triggerCheckForUpdates();
    }, FIFTEEN_MINUTES_MS);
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

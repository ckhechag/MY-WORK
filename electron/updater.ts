import { app, BrowserWindow, ipcMain } from 'electron';
import { autoUpdater, UpdateInfo, ProgressInfo } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';

export interface UpdaterStatusPayload {
  state:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'error';
  currentVersion: string;
  version?: string;
  releaseNotes?: string;
  releaseDate?: string;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  message?: string;
  releasesUrl?: string;
}

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const INITIAL_DELAY_MS = 5000;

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
    return { autoDownload: Boolean(parsed.autoDownload) };
  } catch {
    return { autoDownload: false };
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
  // 1. In packaged builds, electron-builder writes exact owner/repo into resources/app-update.yml
  try {
    const updateYmlPath = path.join(process.resourcesPath || '', 'app-update.yml');
    if (updateYmlPath && fs.existsSync(updateYmlPath)) {
      const yml = fs.readFileSync(updateYmlPath, 'utf-8');
      const ownerMatch = yml.match(/^owner:\s*['"]?([^\s'"]+)['"]?/m);
      const repoMatch = yml.match(/^repo:\s*['"]?([^\s'"]+)['"]?/m);
      if (ownerMatch?.[1] && repoMatch?.[1] && !ownerMatch[1].startsWith('REPLACE_')) {
        return `https://github.com/${ownerMatch[1]}/${repoMatch[1]}/releases`;
      }
    }
  } catch {
    // ignore
  }

  // 2. Fallback to package.json build.publish (object or array)
  try {
    const pkgPath = path.join(app.getAppPath(), 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf-8');
    type PublishEntry = { provider?: string; owner?: string; repo?: string };
    const pkg = JSON.parse(raw) as {
      build?: { publish?: PublishEntry | PublishEntry[] };
    };
    const publishList = Array.isArray(pkg.build?.publish)
      ? pkg.build?.publish
      : pkg.build?.publish
      ? [pkg.build.publish]
      : [];
    const gh = publishList.find((p) => p.provider === 'github');
    if (gh?.owner && gh?.repo && !gh.owner.startsWith('REPLACE_')) {
      return `https://github.com/${gh.owner}/${gh.repo}/releases`;
    }
  } catch {
    // ignore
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

let currentWindowGetter: (() => BrowserWindow | null) | null = null;
let lastStatus: UpdaterStatusPayload = {
  state: 'idle',
  currentVersion: '1.0.0',
  releasesUrl: 'https://github.com',
};
let periodicTimer: NodeJS.Timeout | null = null;
let initialized = false;

function broadcast(payload: UpdaterStatusPayload): void {
  lastStatus = payload;
  const win = currentWindowGetter?.();
  if (win && !win.isDestroyed()) {
    win.webContents.send('updater:status', payload);
  }
}

export function triggerCheckForUpdates(): Promise<UpdaterStatusPayload> {
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();

  if (!app.isPackaged) {
    const devPayload: UpdaterStatusPayload = {
      state: 'not-available',
      currentVersion,
      version: currentVersion,
      releasesUrl,
      message: 'Đang chạy chế độ phát triển (dev). Chức năng tự cập nhật từ GitHub hoạt động trên bản cài đặt .exe.',
    };
    broadcast(devPayload);
    return Promise.resolve(devPayload);
  }

  broadcast({
    state: 'checking',
    currentVersion,
    releasesUrl,
    message: 'Đang kiểm tra bản cập nhật từ GitHub...',
  });

  return autoUpdater
    .checkForUpdates()
    .then(() => lastStatus)
    .catch((err: unknown) => {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể kết nối GitHub Releases để kiểm tra cập nhật.';
      const errPayload: UpdaterStatusPayload = {
        state: 'error',
        currentVersion,
        releasesUrl,
        message: `Chưa thể kiểm tra bản mới (${msg}). Vui lòng kiểm tra kết nối mạng hoặc mở trang GitHub Releases.`,
      };
      broadcast(errPayload);
      return errPayload;
    });
}

export function setupAutoUpdater(getMainWindow: () => BrowserWindow | null): void {
  currentWindowGetter = getMainWindow;
  if (initialized) return;
  initialized = true;

  const prefs = readPrefs();
  const currentVersion = app.getVersion();
  const releasesUrl = getGitHubReleasesUrl();

  lastStatus = {
    state: 'idle',
    currentVersion,
    releasesUrl,
  };

  autoUpdater.autoDownload = prefs.autoDownload;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    broadcast({
      state: 'checking',
      currentVersion,
      releasesUrl,
      message: 'Đang kiểm tra bản cập nhật từ GitHub...',
    });
  });

  autoUpdater.on('update-available', (info: UpdateInfo) => {
    broadcast({
      state: 'available',
      currentVersion,
      version: info.version,
      releaseNotes: formatReleaseNotes(info.releaseNotes),
      releaseDate: info.releaseDate,
      releasesUrl,
      message: `Phát hiện phiên bản mới v${info.version}.`,
    });
  });

  autoUpdater.on('update-not-available', (info: UpdateInfo) => {
    broadcast({
      state: 'not-available',
      currentVersion,
      version: info?.version || currentVersion,
      releasesUrl,
      message: 'Bạn đang sử dụng phiên bản mới nhất.',
    });
  });

  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    broadcast({
      state: 'downloading',
      currentVersion,
      version: lastStatus.version,
      releaseNotes: lastStatus.releaseNotes,
      releaseDate: lastStatus.releaseDate,
      percent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
      releasesUrl,
      message: `Đang tải bản cập nhật (${Math.round(progress.percent)}%)...`,
    });
  });

  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    broadcast({
      state: 'downloaded',
      currentVersion,
      version: info.version,
      releaseNotes: formatReleaseNotes(info.releaseNotes),
      releaseDate: info.releaseDate,
      percent: 100,
      releasesUrl,
      message: `Đã tải xong phiên bản v${info.version}. Sẵn sàng khởi động lại để cài đặt!`,
    });
  });

  autoUpdater.on('error', (error: Error) => {
    broadcast({
      state: 'error',
      currentVersion,
      releasesUrl,
      message: `Lỗi cập nhật: ${error?.message || 'Không thể kết nối GitHub Releases.'}`,
    });
  });

  // Register IPC Handlers
  ipcMain.handle('updater:get-app-version', () => app.getVersion());
  ipcMain.handle('updater:get-releases-url', () => getGitHubReleasesUrl());
  ipcMain.handle('updater:check', () => triggerCheckForUpdates());
  ipcMain.handle('updater:download', async () => {
    if (!app.isPackaged) return;
    await autoUpdater.downloadUpdate();
  });
  ipcMain.handle('updater:quit-and-install', () => {
    if (!app.isPackaged) return;
    autoUpdater.quitAndInstall(false, true);
  });
  ipcMain.handle('updater:get-auto-download', () => readPrefs().autoDownload);
  ipcMain.handle('updater:set-auto-download', (_evt, enabled: boolean) => {
    const next = { autoDownload: Boolean(enabled) };
    writePrefs(next);
    autoUpdater.autoDownload = next.autoDownload;
    return next.autoDownload;
  });

  // Automatic check 5 seconds after boot (packaged builds only) + every 4 hours
  if (app.isPackaged) {
    setTimeout(() => {
      void triggerCheckForUpdates();
    }, INITIAL_DELAY_MS);

    if (periodicTimer) clearInterval(periodicTimer);
    periodicTimer = setInterval(() => {
      void triggerCheckForUpdates();
    }, FOUR_HOURS_MS);
  }
}

export function disposeAutoUpdater(): void {
  if (periodicTimer) {
    clearInterval(periodicTimer);
    periodicTimer = null;
  }
}

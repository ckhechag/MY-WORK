"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getGitHubReleasesUrl = getGitHubReleasesUrl;
exports.triggerCheckForUpdates = triggerCheckForUpdates;
exports.setupAutoUpdater = setupAutoUpdater;
exports.disposeAutoUpdater = disposeAutoUpdater;
const electron_1 = require("electron");
const electron_updater_1 = require("electron-updater");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const INITIAL_DELAY_MS = 5000;
function getPrefsPath() {
    return node_path_1.default.join(electron_1.app.getPath('userData'), 'updater-prefs.json');
}
function readPrefs() {
    try {
        const raw = node_fs_1.default.readFileSync(getPrefsPath(), 'utf-8');
        const parsed = JSON.parse(raw);
        return { autoDownload: Boolean(parsed.autoDownload) };
    }
    catch {
        return { autoDownload: false };
    }
}
function writePrefs(prefs) {
    try {
        node_fs_1.default.writeFileSync(getPrefsPath(), JSON.stringify(prefs, null, 2), 'utf-8');
    }
    catch {
        // ignore disk errors
    }
}
function getGitHubReleasesUrl() {
    try {
        const pkgPath = node_path_1.default.join(electron_1.app.getAppPath(), 'package.json');
        const raw = node_fs_1.default.readFileSync(pkgPath, 'utf-8');
        const pkg = JSON.parse(raw);
        const gh = pkg.build?.publish?.find((p) => p.provider === 'github');
        if (gh?.owner && gh?.repo && !gh.owner.startsWith('REPLACE_')) {
            return `https://github.com/${gh.owner}/${gh.repo}/releases`;
        }
    }
    catch {
        // ignore
    }
    return 'https://github.com';
}
function formatReleaseNotes(notes) {
    if (!notes)
        return '';
    if (typeof notes === 'string')
        return notes;
    if (Array.isArray(notes)) {
        return notes
            .map((entry) => (typeof entry === 'string' ? entry : `${entry.version}: ${entry.note || ''}`))
            .join('\n\n');
    }
    return '';
}
let currentWindowGetter = null;
let lastStatus = {
    state: 'idle',
    currentVersion: '1.0.0',
    releasesUrl: 'https://github.com',
};
let periodicTimer = null;
let initialized = false;
function broadcast(payload) {
    lastStatus = payload;
    const win = currentWindowGetter?.();
    if (win && !win.isDestroyed()) {
        win.webContents.send('updater:status', payload);
    }
}
function triggerCheckForUpdates() {
    const currentVersion = electron_1.app.getVersion();
    const releasesUrl = getGitHubReleasesUrl();
    if (!electron_1.app.isPackaged) {
        const devPayload = {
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
    return electron_updater_1.autoUpdater
        .checkForUpdates()
        .then(() => lastStatus)
        .catch((err) => {
        const msg = err instanceof Error
            ? err.message
            : 'Không thể kết nối GitHub Releases để kiểm tra cập nhật.';
        const errPayload = {
            state: 'error',
            currentVersion,
            releasesUrl,
            message: `Chưa thể kiểm tra bản mới (${msg}). Vui lòng kiểm tra kết nối mạng hoặc mở trang GitHub Releases.`,
        };
        broadcast(errPayload);
        return errPayload;
    });
}
function setupAutoUpdater(getMainWindow) {
    currentWindowGetter = getMainWindow;
    if (initialized)
        return;
    initialized = true;
    const prefs = readPrefs();
    const currentVersion = electron_1.app.getVersion();
    const releasesUrl = getGitHubReleasesUrl();
    lastStatus = {
        state: 'idle',
        currentVersion,
        releasesUrl,
    };
    electron_updater_1.autoUpdater.autoDownload = prefs.autoDownload;
    electron_updater_1.autoUpdater.autoInstallOnAppQuit = true;
    electron_updater_1.autoUpdater.on('checking-for-update', () => {
        broadcast({
            state: 'checking',
            currentVersion,
            releasesUrl,
            message: 'Đang kiểm tra bản cập nhật từ GitHub...',
        });
    });
    electron_updater_1.autoUpdater.on('update-available', (info) => {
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
    electron_updater_1.autoUpdater.on('update-not-available', (info) => {
        broadcast({
            state: 'not-available',
            currentVersion,
            version: info?.version || currentVersion,
            releasesUrl,
            message: 'Bạn đang sử dụng phiên bản mới nhất.',
        });
    });
    electron_updater_1.autoUpdater.on('download-progress', (progress) => {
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
    electron_updater_1.autoUpdater.on('update-downloaded', (info) => {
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
    electron_updater_1.autoUpdater.on('error', (error) => {
        broadcast({
            state: 'error',
            currentVersion,
            releasesUrl,
            message: `Lỗi cập nhật: ${error?.message || 'Không thể kết nối GitHub Releases.'}`,
        });
    });
    // Register IPC Handlers
    electron_1.ipcMain.handle('updater:get-app-version', () => electron_1.app.getVersion());
    electron_1.ipcMain.handle('updater:get-releases-url', () => getGitHubReleasesUrl());
    electron_1.ipcMain.handle('updater:check', () => triggerCheckForUpdates());
    electron_1.ipcMain.handle('updater:download', async () => {
        if (!electron_1.app.isPackaged)
            return;
        await electron_updater_1.autoUpdater.downloadUpdate();
    });
    electron_1.ipcMain.handle('updater:quit-and-install', () => {
        if (!electron_1.app.isPackaged)
            return;
        electron_updater_1.autoUpdater.quitAndInstall(false, true);
    });
    electron_1.ipcMain.handle('updater:get-auto-download', () => readPrefs().autoDownload);
    electron_1.ipcMain.handle('updater:set-auto-download', (_evt, enabled) => {
        const next = { autoDownload: Boolean(enabled) };
        writePrefs(next);
        electron_updater_1.autoUpdater.autoDownload = next.autoDownload;
        return next.autoDownload;
    });
    // Automatic check 5 seconds after boot (packaged builds only) + every 4 hours
    if (electron_1.app.isPackaged) {
        setTimeout(() => {
            void triggerCheckForUpdates();
        }, INITIAL_DELAY_MS);
        if (periodicTimer)
            clearInterval(periodicTimer);
        periodicTimer = setInterval(() => {
            void triggerCheckForUpdates();
        }, FOUR_HOURS_MS);
    }
}
function disposeAutoUpdater() {
    if (periodicTimer) {
        clearInterval(periodicTimer);
        periodicTimer = null;
    }
}

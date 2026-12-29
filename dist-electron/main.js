"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const updater_1 = require("./updater");
const DEFAULT_WIDTH = 1180;
const DEFAULT_HEIGHT = 760;
const MIN_WIDTH = 420;
const MIN_HEIGHT = 560;
const POPUP_SHORTCUT = 'CommandOrControl+Shift+M';
let mainWindow = null;
let tray = null;
let isQuitting = false;
let isAlwaysOnTop = false;
let isShortcutEnabled = true;
function getStateFilePath() {
    return node_path_1.default.join(electron_1.app.getPath('userData'), 'window-state.json');
}
function loadWindowState() {
    try {
        const raw = node_fs_1.default.readFileSync(getStateFilePath(), 'utf-8');
        const parsed = JSON.parse(raw);
        const width = Math.max(MIN_WIDTH, Number(parsed.width) || DEFAULT_WIDTH);
        const height = Math.max(MIN_HEIGHT, Number(parsed.height) || DEFAULT_HEIGHT);
        const state = {
            width,
            height,
            isMaximized: Boolean(parsed.isMaximized),
            alwaysOnTop: Boolean(parsed.alwaysOnTop),
            shortcutEnabled: parsed.shortcutEnabled !== false,
        };
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
            const visible = electron_1.screen.getAllDisplays().some((d) => {
                const b = d.workArea;
                return (parsed.x >= b.x - 100 &&
                    parsed.x < b.x + b.width - 100 &&
                    parsed.y >= b.y - 40 &&
                    parsed.y < b.y + b.height - 60);
            });
            if (visible) {
                state.x = parsed.x;
                state.y = parsed.y;
            }
        }
        return state;
    }
    catch {
        return {
            width: DEFAULT_WIDTH,
            height: DEFAULT_HEIGHT,
            isMaximized: false,
            alwaysOnTop: false,
            shortcutEnabled: true,
        };
    }
}
function saveWindowState() {
    if (!mainWindow || mainWindow.isDestroyed())
        return;
    try {
        const isMaximized = mainWindow.isMaximized();
        const bounds = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
        const state = {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            isMaximized,
            alwaysOnTop: isAlwaysOnTop,
            shortcutEnabled: isShortcutEnabled,
        };
        node_fs_1.default.writeFileSync(getStateFilePath(), JSON.stringify(state, null, 2), 'utf-8');
    }
    catch {
        // ignore disk errors
    }
}
function getIconPath() {
    const candidates = [
        node_path_1.default.join(electron_1.app.getAppPath(), 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
        node_path_1.default.join(process.resourcesPath || '', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
        node_path_1.default.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    ];
    for (const p of candidates) {
        if (p && node_fs_1.default.existsSync(p))
            return p;
    }
    return '';
}
function showAndFocusWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) {
        createMainWindow();
        return;
    }
    if (mainWindow.isMinimized())
        mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
}
function toggleWindowPopup() {
    if (!mainWindow || mainWindow.isDestroyed()) {
        createMainWindow();
        return;
    }
    if (mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused()) {
        mainWindow.hide();
    }
    else {
        showAndFocusWindow();
    }
}
function setAlwaysOnTopState(next) {
    isAlwaysOnTop = Boolean(next);
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setAlwaysOnTop(isAlwaysOnTop, 'floating');
        mainWindow.webContents.send('window:always-on-top-changed', isAlwaysOnTop);
    }
    updateTrayMenu();
    saveWindowState();
    return isAlwaysOnTop;
}
function applyGlobalShortcut(enabled) {
    electron_1.globalShortcut.unregister(POPUP_SHORTCUT);
    if (enabled) {
        try {
            const ok = electron_1.globalShortcut.register(POPUP_SHORTCUT, () => toggleWindowPopup());
            isShortcutEnabled = ok;
        }
        catch {
            isShortcutEnabled = false;
        }
    }
    else {
        isShortcutEnabled = false;
    }
    saveWindowState();
    return isShortcutEnabled;
}
function updateTrayMenu() {
    if (!tray)
        return;
    const contextMenu = electron_1.Menu.buildFromTemplate([
        {
            label: 'Mở / Hiện MY WORK',
            click: () => showAndFocusWindow(),
        },
        {
            label: 'Ghim nổi trên màn hình',
            type: 'checkbox',
            checked: isAlwaysOnTop,
            click: (item) => {
                setAlwaysOnTopState(item.checked);
            },
        },
        { type: 'separator' },
        {
            label: 'Kiểm tra cập nhật...',
            click: () => {
                showAndFocusWindow();
                void (0, updater_1.triggerCheckForUpdates)();
            },
        },
        { type: 'separator' },
        {
            label: 'Thoát hẳn phần mềm',
            click: () => {
                isQuitting = true;
                saveWindowState();
                electron_1.app.quit();
            },
        },
    ]);
    tray.setContextMenu(contextMenu);
}
function createTray() {
    if (tray)
        return;
    const iconPath = getIconPath();
    const icon = iconPath ? electron_1.nativeImage.createFromPath(iconPath) : electron_1.nativeImage.createEmpty();
    tray = new electron_1.Tray(icon);
    tray.setToolTip('MY WORK — Hành chính & Lịch Vạn Niên (Ctrl+Shift+M)');
    tray.on('click', () => toggleWindowPopup());
    tray.on('double-click', () => showAndFocusWindow());
    updateTrayMenu();
}
function isSafeExternalUrl(url) {
    return /^https?:\/\//i.test(url) || /^mailto:/i.test(url);
}
function createMainWindow() {
    const saved = loadWindowState();
    isAlwaysOnTop = Boolean(saved.alwaysOnTop);
    isShortcutEnabled = saved.shortcutEnabled !== false;
    const iconPath = getIconPath();
    const isWindows = process.platform === 'win32';
    mainWindow = new electron_1.BrowserWindow({
        x: saved.x,
        y: saved.y,
        width: saved.width,
        height: saved.height,
        minWidth: MIN_WIDTH,
        minHeight: MIN_HEIGHT,
        resizable: true,
        minimizable: true,
        maximizable: true,
        movable: true,
        closable: true,
        show: false,
        autoHideMenuBar: true,
        backgroundColor: '#F4F6F9',
        icon: iconPath || undefined,
        title: 'MY WORK — Hành chính & Lịch Vạn Niên',
        ...(isWindows
            ? {
                titleBarStyle: 'hidden',
                titleBarOverlay: {
                    color: '#C1272D',
                    symbolColor: '#FFFFFF',
                    height: 40,
                },
            }
            : {}),
        webPreferences: {
            preload: node_path_1.default.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });
    if (saved.isMaximized) {
        mainWindow.maximize();
    }
    if (isAlwaysOnTop) {
        mainWindow.setAlwaysOnTop(true, 'floating');
    }
    // Prevent white flash on launch
    mainWindow.once('ready-to-show', () => {
        if (!mainWindow)
            return;
        mainWindow.show();
        mainWindow.focus();
    });
    // Save window bounds on move/resize
    let saveTimer = null;
    const scheduleSave = () => {
        if (saveTimer)
            clearTimeout(saveTimer);
        saveTimer = setTimeout(saveWindowState, 250);
    };
    mainWindow.on('resize', scheduleSave);
    mainWindow.on('move', scheduleSave);
    mainWindow.on('maximize', scheduleSave);
    mainWindow.on('unmaximize', scheduleSave);
    // Minimize to System Tray instead of quitting on close button
    mainWindow.on('close', (event) => {
        saveWindowState();
        if (!isQuitting) {
            event.preventDefault();
            mainWindow?.hide();
        }
    });
    // Intercept external links and open in system default browser
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        // Allow Firebase/Google Auth popup windows only on trusted auth domains?
        // Google blocks embedded Electron user agents (403 disallowed_useragent),
        // so open external http/https URLs in the system default browser safely.
        if (isSafeExternalUrl(url)) {
            void electron_1.shell.openExternal(url);
        }
        return { action: 'deny' };
    });
    mainWindow.webContents.on('will-navigate', (event, url) => {
        const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:3000';
        const isLocalFile = url.startsWith('file://');
        const isDevServer = url.startsWith(devUrl);
        if (!isLocalFile && !isDevServer && isSafeExternalUrl(url)) {
            event.preventDefault();
            void electron_1.shell.openExternal(url);
        }
    });
    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    if (devServerUrl) {
        void mainWindow.loadURL(devServerUrl);
    }
    else {
        void mainWindow.loadFile(node_path_1.default.join(electron_1.app.getAppPath(), 'dist', 'index.html'));
    }
}
function registerIpcHandlers() {
    electron_1.ipcMain.handle('window:toggle-always-on-top', () => setAlwaysOnTopState(!isAlwaysOnTop));
    electron_1.ipcMain.handle('window:get-always-on-top', () => isAlwaysOnTop);
    electron_1.ipcMain.handle('window:toggle-shortcut', (_evt, enabled) => applyGlobalShortcut(enabled));
    electron_1.ipcMain.handle('window:get-shortcut-enabled', () => isShortcutEnabled);
    electron_1.ipcMain.handle('window:minimize', () => mainWindow?.minimize());
    electron_1.ipcMain.handle('window:toggle-maximize', () => {
        if (!mainWindow)
            return;
        if (mainWindow.isMaximized())
            mainWindow.unmaximize();
        else
            mainWindow.maximize();
    });
    electron_1.ipcMain.handle('window:close', () => mainWindow?.close());
    electron_1.ipcMain.handle('window:show', () => showAndFocusWindow());
    electron_1.ipcMain.handle('window:open-external', async (_evt, url) => {
        if (typeof url === 'string' && isSafeExternalUrl(url)) {
            await electron_1.shell.openExternal(url);
        }
    });
}
// Single Instance Lock: reopening pops up the existing window
const gotTheLock = electron_1.app.requestSingleInstanceLock();
if (!gotTheLock) {
    electron_1.app.quit();
}
else {
    electron_1.app.on('second-instance', () => {
        showAndFocusWindow();
    });
    electron_1.app.whenReady().then(() => {
        registerIpcHandlers();
        createMainWindow();
        createTray();
        applyGlobalShortcut(isShortcutEnabled);
        (0, updater_1.setupAutoUpdater)(() => mainWindow);
        electron_1.app.on('activate', () => {
            showAndFocusWindow();
        });
    });
    electron_1.app.on('before-quit', () => {
        isQuitting = true;
        saveWindowState();
    });
    electron_1.app.on('will-quit', () => {
        electron_1.globalShortcut.unregisterAll();
        (0, updater_1.disposeAutoUpdater)();
    });
    electron_1.app.on('window-all-closed', () => {
        if (process.platform !== 'darwin' && isQuitting) {
            electron_1.app.quit();
        }
    });
}

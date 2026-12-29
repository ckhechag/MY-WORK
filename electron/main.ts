import {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  screen,
  shell,
  nativeImage,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  disposeAutoUpdater,
  notifyOtaRolledBack,
  setupAutoUpdater,
  triggerCheckForUpdates,
} from './updater';
import {
  getActiveWebEntryPath,
  startBootHealthGuard,
} from './otaUpdater';
import {
  cancelPendingGoogleAuth,
  disposeGoogleAuthTimers,
  registerGoogleAuthIpc,
} from './googleAuth';

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
  alwaysOnTop?: boolean;
  shortcutEnabled?: boolean;
}

const DEFAULT_WIDTH = 1120;
const DEFAULT_HEIGHT = 760;
const MIN_WIDTH = 420;
const MIN_HEIGHT = 560;
const POPUP_SHORTCUT = 'CommandOrControl+Shift+M';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let isAlwaysOnTop = false;
let isShortcutEnabled = true;

function getStateFilePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function getClampedDefaultSize(): { width: number; height: number } {
  try {
    const wa = screen.getPrimaryDisplay().workAreaSize;
    return {
      width: Math.max(MIN_WIDTH, Math.min(DEFAULT_WIDTH, wa.width - 24)),
      height: Math.max(MIN_HEIGHT, Math.min(DEFAULT_HEIGHT, wa.height - 24)),
    };
  } catch {
    return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  }
}

function loadWindowState(): WindowState {
  const defaults = getClampedDefaultSize();
  try {
    const raw = fs.readFileSync(getStateFilePath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<WindowState>;
    const wa = screen.getPrimaryDisplay().workAreaSize;
    const width = Math.max(MIN_WIDTH, Math.min(Number(parsed.width) || defaults.width, wa.width));
    const height = Math.max(MIN_HEIGHT, Math.min(Number(parsed.height) || defaults.height, wa.height));
    const state: WindowState = {
      width,
      height,
      isMaximized: Boolean(parsed.isMaximized),
      alwaysOnTop: Boolean(parsed.alwaysOnTop),
      shortcutEnabled: parsed.shortcutEnabled !== false,
    };

    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
      const visible = screen.getAllDisplays().some((d) => {
        const b = d.workArea;
        return (
          parsed.x! >= b.x - 100 &&
          parsed.x! < b.x + b.width - 100 &&
          parsed.y! >= b.y - 40 &&
          parsed.y! < b.y + b.height - 60
        );
      });
      if (visible) {
        state.x = parsed.x;
        state.y = parsed.y;
      }
    }
    return state;
  } catch {
    return {
      width: defaults.width,
      height: defaults.height,
      isMaximized: false,
      alwaysOnTop: false,
      shortcutEnabled: true,
    };
  }
}

function saveWindowState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const isMaximized = mainWindow.isMaximized();
    const bounds = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    const state: WindowState = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      isMaximized,
      alwaysOnTop: isAlwaysOnTop,
      shortcutEnabled: isShortcutEnabled,
    };
    fs.writeFileSync(getStateFilePath(), JSON.stringify(state, null, 2), 'utf-8');
  } catch {
    // ignore disk errors
  }
}

function resolveAssetPath(relativePath: string): string {
  const candidates = app.isPackaged
    ? [
        path.join(app.getAppPath(), relativePath),
        path.join(process.resourcesPath || '', relativePath),
        path.join(__dirname, '..', relativePath),
      ]
    : [
        path.join(process.cwd(), relativePath),
        path.join(app.getAppPath(), relativePath),
        path.join(__dirname, '..', relativePath),
      ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return '';
}

function getWindowIconPath(): string {
  const preferred =
    process.platform === 'win32'
      ? ['build/icon.ico', 'build/icon.png']
      : ['build/icon.png', 'build/icon.ico'];
  for (const rel of preferred) {
    const resolved = resolveAssetPath(rel);
    if (resolved) return resolved;
  }
  return '';
}

function getTrayIconImage(): Electron.NativeImage {
  // On Windows, nativeImage loaded from tray-icon.png resized to 16x16 stays sharp,
  // while keeping icon.ico / icon.png fallbacks for high-DPI and non-Windows systems.
  const trayPngPath = resolveAssetPath('build/tray-icon.png');
  if (trayPngPath) {
    const img = nativeImage.createFromPath(trayPngPath);
    if (!img.isEmpty()) {
      return process.platform === 'win32' ? img.resize({ width: 16, height: 16, quality: 'best' }) : img;
    }
  }
  const fallbackPath = getWindowIconPath();
  if (fallbackPath) {
    const img = nativeImage.createFromPath(fallbackPath);
    if (!img.isEmpty()) {
      return process.platform === 'win32' ? img.resize({ width: 16, height: 16, quality: 'best' }) : img;
    }
  }
  return nativeImage.createEmpty();
}

function showAndFocusWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function toggleWindowPopup(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    showAndFocusWindow();
  }
}

function setAlwaysOnTopState(next: boolean): boolean {
  isAlwaysOnTop = Boolean(next);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(isAlwaysOnTop, 'floating');
    mainWindow.webContents.send('window:always-on-top-changed', isAlwaysOnTop);
  }
  updateTrayMenu();
  saveWindowState();
  return isAlwaysOnTop;
}

function applyGlobalShortcut(enabled: boolean): boolean {
  globalShortcut.unregister(POPUP_SHORTCUT);
  if (enabled) {
    try {
      const ok = globalShortcut.register(POPUP_SHORTCUT, () => toggleWindowPopup());
      isShortcutEnabled = ok;
    } catch {
      isShortcutEnabled = false;
    }
  } else {
    isShortcutEnabled = false;
  }
  saveWindowState();
  return isShortcutEnabled;
}

function updateTrayMenu(): void {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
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
        void triggerCheckForUpdates();
      },
    },
    { type: 'separator' },
    {
      label: 'Thoát hẳn phần mềm',
      click: () => {
        isQuitting = true;
        saveWindowState();
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

function createTray(): void {
  if (tray) return;
  const icon = getTrayIconImage();
  tray = new Tray(icon);
  tray.setToolTip('MY WORK — Hành chính & Lịch Vạn Niên (Ctrl+Shift+M)');
  tray.on('click', () => toggleWindowPopup());
  tray.on('double-click', () => showAndFocusWindow());
  updateTrayMenu();
}

function isSafeExternalUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || /^mailto:/i.test(url);
}

function createMainWindow(): void {
  const saved = loadWindowState();
  isAlwaysOnTop = Boolean(saved.alwaysOnTop);
  isShortcutEnabled = saved.shortcutEnabled !== false;

  const iconPath = getWindowIconPath();
  const isWindows = process.platform === 'win32';

  const preloadPath = path.join(__dirname, 'preload.cjs');
  const preloadExists = fs.existsSync(preloadPath);
  console.log(
    `[MY WORK] Loading preload bridge -> ${preloadPath} (exists: ${preloadExists}, isPackaged: ${app.isPackaged})`
  );

  mainWindow = new BrowserWindow({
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
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: {
            color: '#C1272D',
            symbolColor: '#FFFFFF',
            height: 40,
          },
        }
      : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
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
    if (!mainWindow) return;
    mainWindow.show();
    mainWindow.focus();
  });

  // Save window bounds on move/resize
  let saveTimer: NodeJS.Timeout | null = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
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
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:3000';
    const isLocalFile = url.startsWith('file://');
    const isDevServer = url.startsWith(devUrl);
    if (!isLocalFile && !isDevServer && isSafeExternalUrl(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    const activeEntry = getActiveWebEntryPath();
    console.log(
      `[OTA] Launching UI from ${activeEntry.source}: ${activeEntry.indexPath} (${activeEntry.webVersion}, pendingConfirm=${activeEntry.pendingConfirm})`
    );
    if (activeEntry.pendingConfirm) {
      startBootHealthGuard(mainWindow, (entry, reason) => {
        notifyOtaRolledBack(entry, reason);
      });
    }
    void mainWindow.loadFile(activeEntry.indexPath);
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('window:toggle-always-on-top', () => setAlwaysOnTopState(!isAlwaysOnTop));
  ipcMain.handle('window:get-always-on-top', () => isAlwaysOnTop);
  ipcMain.handle('window:toggle-shortcut', (_evt, enabled: boolean) => applyGlobalShortcut(enabled));
  ipcMain.handle('window:get-shortcut-enabled', () => isShortcutEnabled);
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:show', () => showAndFocusWindow());
  ipcMain.handle('window:open-external', async (_evt, url: string) => {
    if (typeof url === 'string' && isSafeExternalUrl(url)) {
      await shell.openExternal(url);
    }
  });
}

// Single Instance Lock: reopening pops up the existing window
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showAndFocusWindow();
  });

  app.whenReady().then(() => {
    registerIpcHandlers();
    registerGoogleAuthIpc(() => mainWindow);
    createMainWindow();
    createTray();
    applyGlobalShortcut(isShortcutEnabled);
    setupAutoUpdater(() => mainWindow);

    app.on('activate', () => {
      showAndFocusWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    saveWindowState();
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    cancelPendingGoogleAuth();
    disposeGoogleAuthTimers();
    disposeAutoUpdater();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    }
  });
}

import { contextBridge, ipcRenderer } from 'electron';

const electronAPI = {
  isElectron: true,
  platform: process.platform,
  window: {
    toggleAlwaysOnTop: (): Promise<boolean> => ipcRenderer.invoke('window:toggle-always-on-top'),
    getAlwaysOnTop: (): Promise<boolean> => ipcRenderer.invoke('window:get-always-on-top'),
    toggleShortcut: (enabled: boolean): Promise<boolean> =>
      ipcRenderer.invoke('window:toggle-shortcut', enabled),
    getShortcutEnabled: (): Promise<boolean> => ipcRenderer.invoke('window:get-shortcut-enabled'),
    minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: (): Promise<void> => ipcRenderer.invoke('window:toggle-maximize'),
    close: (): Promise<void> => ipcRenderer.invoke('window:close'),
    show: (): Promise<void> => ipcRenderer.invoke('window:show'),
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('window:open-external', url),
    onAlwaysOnTopChanged: (callback: (value: boolean) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, value: boolean) => callback(value);
      ipcRenderer.on('window:always-on-top-changed', handler);
      return () => ipcRenderer.removeListener('window:always-on-top-changed', handler);
    },
  },
  updater: {
    getAppVersion: (): Promise<string> => ipcRenderer.invoke('updater:get-app-version'),
    getReleasesUrl: (): Promise<string> => ipcRenderer.invoke('updater:get-releases-url'),
    checkForUpdates: () => ipcRenderer.invoke('updater:check'),
    downloadUpdate: (): Promise<void> => ipcRenderer.invoke('updater:download'),
    quitAndInstall: (): Promise<void> => ipcRenderer.invoke('updater:quit-and-install'),
    setAutoDownload: (enabled: boolean): Promise<boolean> =>
      ipcRenderer.invoke('updater:set-auto-download', enabled),
    getAutoDownload: (): Promise<boolean> => ipcRenderer.invoke('updater:get-auto-download'),
    onStatus: (callback: (payload: unknown) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
      ipcRenderer.on('updater:status', handler);
      return () => ipcRenderer.removeListener('updater:status', handler);
    },
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);

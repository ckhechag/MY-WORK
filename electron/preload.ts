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
    getOtaInfo: () => ipcRenderer.invoke('updater:get-ota-info'),
    checkForUpdates: () => ipcRenderer.invoke('updater:check'),
    downloadUpdate: (): Promise<void> => ipcRenderer.invoke('updater:download'),
    applyOtaNow: () => ipcRenderer.invoke('updater:apply-ota-now'),
    confirmBootHealthy: () => ipcRenderer.invoke('updater:confirm-boot-healthy'),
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
  auth: {
    signIn: (options?: {
      scopes?: string[];
      prompt?: 'select_account' | 'consent' | 'consent select_account';
    }) => ipcRenderer.invoke('auth:sign-in', options),
    requestAdditionalScopes: (scopes: string[]) =>
      ipcRenderer.invoke('auth:request-additional-scopes', scopes),
    getValidAccessToken: (requiredScope?: string) =>
      ipcRenderer.invoke('auth:get-valid-access-token', requiredScope),
    forceRefreshToken: (requiredScope?: string) =>
      ipcRenderer.invoke('auth:force-refresh-token', requiredScope),
    reopenPendingAuth: (): Promise<boolean> => ipcRenderer.invoke('auth:reopen-pending'),
    cancelPendingAuth: (): Promise<void> => ipcRenderer.invoke('auth:cancel-pending'),
    signOut: (): Promise<void> => ipcRenderer.invoke('auth:sign-out'),
    restoreSession: () => ipcRenderer.invoke('auth:restore-session'),
    getAuthStatus: () => ipcRenderer.invoke('auth:get-status'),
    getOAuthConfigStatus: () => ipcRenderer.invoke('auth:get-oauth-config-status'),
    saveOAuthConfig: (payload: { clientId: string; clientSecret?: string }) =>
      ipcRenderer.invoke('auth:save-oauth-config', payload),
    importOAuthJsonFile: () => ipcRenderer.invoke('auth:import-oauth-json'),
    resetOAuthConfig: () => ipcRenderer.invoke('auth:reset-oauth-config'),
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);

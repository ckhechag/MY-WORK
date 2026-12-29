export type UpdaterStatusState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface UpdaterStatusPayload {
  state: UpdaterStatusState;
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

export interface ElectronAPI {
  isElectron: boolean;
  platform: string;
  window: {
    toggleAlwaysOnTop: () => Promise<boolean>;
    getAlwaysOnTop: () => Promise<boolean>;
    toggleShortcut: (enabled: boolean) => Promise<boolean>;
    getShortcutEnabled: () => Promise<boolean>;
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<void>;
    close: () => Promise<void>;
    show: () => Promise<void>;
    openExternal: (url: string) => Promise<void>;
    onAlwaysOnTopChanged: (callback: (value: boolean) => void) => () => void;
  };
  updater: {
    getAppVersion: () => Promise<string>;
    getReleasesUrl: () => Promise<string>;
    checkForUpdates: () => Promise<UpdaterStatusPayload>;
    downloadUpdate: () => Promise<void>;
    quitAndInstall: () => Promise<void>;
    setAutoDownload: (enabled: boolean) => Promise<boolean>;
    getAutoDownload: () => Promise<boolean>;
    onStatus: (callback: (payload: UpdaterStatusPayload) => void) => () => void;
  };
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};

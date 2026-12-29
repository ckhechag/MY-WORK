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

export interface ElectronAuthAccount {
  id?: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface ElectronUserProfile {
  id: string;
  name: string;
  email: string;
  picture: string;
  accessToken?: string;
}

export interface ElectronAuthResult {
  ok: boolean;
  success?: boolean;
  cancelled?: boolean;
  error?: string;
  code?: string;
  idToken?: string;
  accessToken?: string;
  expiresAt?: number;
  grantedScopes: string[];
  account?: ElectronAuthAccount;
  user?: ElectronUserProfile;
  offline?: boolean;
}

export interface ElectronRefreshResult {
  ok: boolean;
  accessToken?: string;
  idToken?: string;
  expiresAt?: number;
  grantedScopes: string[];
  account?: ElectronAuthAccount;
  error?: string;
}

export interface ElectronAuthStatus {
  isSignedIn: boolean;
  hasRefreshToken: boolean;
  grantedScopes: string[];
  expiresAt: number | null;
  account?: ElectronAuthAccount;
  user?: ElectronUserProfile;
  isConfigured: boolean;
  secureStorageAvailable: boolean;
}

export type OAuthConfigSource = 'user_saved' | 'embedded' | 'env' | 'none';

export interface OAuthConfigStatus {
  isConfigured: boolean;
  source: OAuthConfigSource;
  maskedClientId?: string;
  hasClientSecret: boolean;
  hasUserOverride: boolean;
  secureStorageAvailable: boolean;
}

export interface OAuthConfigMutationResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  status: OAuthConfigStatus;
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
  auth: {
    signIn: (options?: {
      scopes?: string[];
      prompt?: 'select_account' | 'consent' | 'consent select_account';
    }) => Promise<ElectronAuthResult>;
    requestAdditionalScopes: (scopes: string[]) => Promise<ElectronAuthResult>;
    getValidAccessToken: (requiredScope?: string) => Promise<ElectronRefreshResult>;
    forceRefreshToken: (requiredScope?: string) => Promise<ElectronRefreshResult>;
    reopenPendingAuth: () => Promise<boolean>;
    cancelPendingAuth: () => Promise<void>;
    signOut: () => Promise<void>;
    restoreSession: () => Promise<ElectronAuthResult>;
    getAuthStatus: () => Promise<ElectronAuthStatus>;
    getOAuthConfigStatus: () => Promise<OAuthConfigStatus>;
    saveOAuthConfig: (payload: {
      clientId: string;
      clientSecret?: string;
    }) => Promise<OAuthConfigMutationResult>;
    importOAuthJsonFile: () => Promise<OAuthConfigMutationResult>;
    resetOAuthConfig: () => Promise<OAuthConfigMutationResult>;
  };
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};

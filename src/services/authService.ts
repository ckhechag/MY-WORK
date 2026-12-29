import { User } from '../types';
import { ElectronAuthResult } from '../electron';
import {
  BASE_SCOPES,
  CALENDAR_EVENTS_SCOPE,
  DRIVE_FILE_SCOPE,
  clearSessionMemory,
  getAccessToken,
  getGrantedScopes,
  hasGrantedScope,
  isFirebaseEnabled,
  setAccessToken,
  setGrantedScopes,
  signInWithGoogleCredential,
  signInWithGoogleScopes,
  signOutUser,
} from './firebaseService';
import { setDriveTokenRefresher } from './driveService';
import { setCalendarTokenRefresher } from './calendarService';

export const ALL_REQUIRED_SCOPES = [
  ...BASE_SCOPES,
  DRIVE_FILE_SCOPE,
  CALENDAR_EVENTS_SCOPE,
];

export { BASE_SCOPES, DRIVE_FILE_SCOPE, CALENDAR_EVENTS_SCOPE };

export interface DualAuthResult {
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
  firebaseSynced: boolean;
}

export interface DualAuthError {
  cancelled?: boolean;
  code?: string;
  message: string;
}

export function isElectronAuthAvailable(): boolean {
  return Boolean(window.electronAPI?.isElectron && window.electronAPI?.auth);
}

function mapElectronResultToUser(res: ElectronAuthResult): User {
  if (res.user && (res.user.email || res.user.id)) {
    return {
      id: res.user.id || res.user.email || 'google_user',
      name:
        res.user.name ||
        (res.user.email ? res.user.email.split('@')[0] : 'Người dùng Google'),
      email: res.user.email || '',
      picture: res.user.picture || '',
      accessToken: res.accessToken || res.user.accessToken || undefined,
    };
  }
  const acc = res.account;
  const email = acc?.email || '';
  return {
    id: acc?.id || email || 'google_user',
    name: acc?.name || (email ? email.split('@')[0] : 'Người dùng Google'),
    email,
    picture: acc?.picture || '',
    accessToken: res.accessToken || undefined,
  };
}

/**
 * Bridges tokens to Firebase Auth independently (non-blocking).
 * If Firebase is disabled or rejects the Desktop OAuth Client credential
 * (e.g., auth/invalid-credential), NEVER log out or throw — keep the verified Google session.
 */
async function tryBridgeFirebase(
  baseUser: User,
  idToken?: string,
  accessToken?: string,
  grantedScopes?: string[]
): Promise<{ user: User; firebaseSynced: boolean }> {
  if (!isFirebaseEnabled || (!idToken && !accessToken)) {
    return { user: baseUser, firebaseSynced: false };
  }
  try {
    const bridged = await signInWithGoogleCredential(idToken, accessToken, grantedScopes);
    return {
      user: {
        ...bridged.user,
        name: bridged.user.name || baseUser.name,
        email: bridged.user.email || baseUser.email,
        picture: bridged.user.picture || baseUser.picture,
        accessToken: accessToken || bridged.user.accessToken,
      },
      firebaseSynced: true,
    };
  } catch {
    // Keep desktop Google session intact — app falls back cleanly to Drive + localStorage
    return { user: baseUser, firebaseSynced: false };
  }
}

/**
 * 1-tap full Sign-In (openid, email, profile, drive.file, calendar.events).
 * - Electron (.exe): RFC 8252 snug Edge/Chrome popup + Loopback (127.0.0.1:0) + PKCE S256
 *   Requests offline refresh_token when not yet saved so user stays signed in until explicit logout.
 * - Web: Firebase Auth signInWithPopup (GoogleAuthProvider)
 */
export async function signInWithGoogleDualMode(): Promise<DualAuthResult> {
  if (isElectronAuthAvailable() && window.electronAPI) {
    let promptMode: 'select_account' | 'consent select_account' = 'consent select_account';
    try {
      const status = await window.electronAPI.auth.getAuthStatus();
      if (status.hasRefreshToken) {
        promptMode = 'select_account';
      }
    } catch {
      promptMode = 'consent select_account';
    }

    const res = await window.electronAPI.auth.signIn({
      scopes: ALL_REQUIRED_SCOPES,
      prompt: promptMode,
    });

    if (!res.ok && !res.success) {
      const err: DualAuthError = {
        cancelled: Boolean(res.cancelled),
        code: res.code,
        message: res.error || 'Không thể hoàn tất đăng nhập Google.',
      };
      throw err;
    }

    const grantedScopes = res.grantedScopes?.length ? res.grantedScopes : BASE_SCOPES;
    if (res.accessToken) setAccessToken(res.accessToken);
    setGrantedScopes(grantedScopes);

    const desktopUser = mapElectronResultToUser(res);
    const { user, firebaseSynced } = await tryBridgeFirebase(
      desktopUser,
      res.idToken,
      res.accessToken,
      grantedScopes
    );

    return {
      user,
      accessToken: res.accessToken || null,
      grantedScopes: getGrantedScopes().length ? getGrantedScopes() : grantedScopes,
      firebaseSynced,
    };
  }

  // Standard Web flow with all required scopes once
  const webRes = await signInWithGoogleScopes(ALL_REQUIRED_SCOPES, 'select_account');
  return { ...webRes, firebaseSynced: true };
}

/**
 * Step 2/3: Incremental Authorization for Google Drive (drive.file) or Calendar (calendar.events).
 */
export async function requestAdditionalGoogleScopes(
  scopes: string[]
): Promise<DualAuthResult> {
  const safeScopes = scopes.filter((s) => s !== 'https://www.googleapis.com/auth/drive');

  if (isElectronAuthAvailable() && window.electronAPI) {
    const res = await window.electronAPI.auth.requestAdditionalScopes(safeScopes);
    if (!res.ok && !res.success) {
      const err: DualAuthError = {
        cancelled: Boolean(res.cancelled),
        code: res.code,
        message: res.error || 'Chưa được cấp thêm quyền truy cập Google.',
      };
      throw err;
    }

    const grantedScopes = res.grantedScopes?.length
      ? Array.from(new Set([...getGrantedScopes(), ...res.grantedScopes]))
      : getGrantedScopes();
    if (res.accessToken) setAccessToken(res.accessToken);
    if (grantedScopes.length) setGrantedScopes(grantedScopes);

    const desktopUser = mapElectronResultToUser(res);
    const { user, firebaseSynced } = await tryBridgeFirebase(
      desktopUser,
      res.idToken,
      res.accessToken,
      grantedScopes
    );

    return {
      user,
      accessToken: res.accessToken || getAccessToken(),
      grantedScopes,
      firebaseSynced,
    };
  }

  // Standard Web incremental authorization
  const webRes = await signInWithGoogleScopes(safeScopes, 'consent');
  return { ...webRes, firebaseSynced: true };
}

/**
 * Returns a valid access token for the required scope.
 */
export async function getValidGoogleAccessToken(
  requiredScope: string = DRIVE_FILE_SCOPE,
  interactive = false
): Promise<{ accessToken: string | null; grantedScopes: string[] }> {
  if (isElectronAuthAvailable() && window.electronAPI) {
    const refreshed = await window.electronAPI.auth.getValidAccessToken(requiredScope);
    if (refreshed.grantedScopes?.length) {
      setGrantedScopes(refreshed.grantedScopes);
    }
    if (refreshed.ok && refreshed.accessToken) {
      setAccessToken(refreshed.accessToken);
      return {
        accessToken: refreshed.accessToken,
        grantedScopes: refreshed.grantedScopes || getGrantedScopes(),
      };
    }

    if (!interactive) {
      return {
        accessToken: null,
        grantedScopes: refreshed.grantedScopes || getGrantedScopes(),
      };
    }

    const granted = await requestAdditionalGoogleScopes([requiredScope]);
    return {
      accessToken: granted.accessToken,
      grantedScopes: granted.grantedScopes,
    };
  }

  // Web mode: check in-memory token & scope
  const currentToken = getAccessToken();
  if (currentToken && hasGrantedScope(requiredScope)) {
    return {
      accessToken: currentToken,
      grantedScopes: getGrantedScopes(),
    };
  }

  if (!interactive) {
    return {
      accessToken: null,
      grantedScopes: getGrantedScopes(),
    };
  }

  const granted = await requestAdditionalGoogleScopes([requiredScope]);
  return {
    accessToken: granted.accessToken,
    grantedScopes: granted.grantedScopes,
  };
}

/**
 * Forces a fresh access token via Electron refresh_token (used for transparent 401 retry).
 */
export async function forceRefreshGoogleAccessToken(
  requiredScope?: string
): Promise<string | null> {
  if (isElectronAuthAvailable() && window.electronAPI?.auth.forceRefreshToken) {
    try {
      const refreshed = await window.electronAPI.auth.forceRefreshToken(requiredScope);
      if (refreshed.grantedScopes?.length) {
        setGrantedScopes(refreshed.grantedScopes);
      }
      if (refreshed.ok && refreshed.accessToken) {
        setAccessToken(refreshed.accessToken);
        return refreshed.accessToken;
      }
    } catch {
      return null;
    }
  }
  return null;
}

// Register automatic transparent 401 retry refreshers for Drive & Calendar
setDriveTokenRefresher(() => forceRefreshGoogleAccessToken(DRIVE_FILE_SCOPE));
setCalendarTokenRefresher(() => forceRefreshGoogleAccessToken(CALENDAR_EVENTS_SCOPE));

/**
 * Restores Electron encrypted OAuth session (profile + access token + scopes) on app boot
 * without opening a browser window. Never logs out when offline.
 */
export async function restoreDesktopAuthSilently(): Promise<{
  isSignedIn: boolean;
  user: User | null;
  accessToken: string | null;
  grantedScopes: string[];
  hasDriveAccess: boolean;
  hasCalendarAccess: boolean;
  firebaseSynced: boolean;
  secureStorageAvailable: boolean;
  offline?: boolean;
}> {
  if (!isElectronAuthAvailable() || !window.electronAPI) {
    const scopes = getGrantedScopes();
    return {
      isSignedIn: false,
      user: null,
      accessToken: getAccessToken(),
      grantedScopes: scopes,
      hasDriveAccess: Boolean(getAccessToken() && scopes.includes(DRIVE_FILE_SCOPE)),
      hasCalendarAccess: Boolean(getAccessToken() && scopes.includes(CALENDAR_EVENTS_SCOPE)),
      firebaseSynced: isFirebaseEnabled,
      secureStorageAvailable: false,
      offline: false,
    };
  }

  const status = await window.electronAPI.auth.getAuthStatus();
  const restored = await window.electronAPI.auth.restoreSession();

  if (!restored.ok && !restored.success) {
    return {
      isSignedIn: false,
      user: null,
      accessToken: null,
      grantedScopes: [],
      hasDriveAccess: false,
      hasCalendarAccess: false,
      firebaseSynced: false,
      secureStorageAvailable: status.secureStorageAvailable,
      offline: false,
    };
  }

  const grantedScopes = restored.grantedScopes?.length ? restored.grantedScopes : BASE_SCOPES;
  if (restored.accessToken) setAccessToken(restored.accessToken);
  setGrantedScopes(grantedScopes);

  const desktopUser = mapElectronResultToUser(restored);
  const { user, firebaseSynced } = await tryBridgeFirebase(
    desktopUser,
    restored.idToken,
    restored.accessToken,
    grantedScopes
  );

  const hasDriveAccess = Boolean(
    restored.accessToken && grantedScopes.includes(DRIVE_FILE_SCOPE)
  );
  const hasCalendarAccess = Boolean(
    restored.accessToken && grantedScopes.includes(CALENDAR_EVENTS_SCOPE)
  );

  return {
    isSignedIn: true,
    user,
    accessToken: restored.accessToken || null,
    grantedScopes,
    hasDriveAccess,
    hasCalendarAccess,
    firebaseSynced,
    secureStorageAvailable: status.secureStorageAvailable,
    offline: Boolean(restored.offline),
  };
}

export async function signOutGoogleDualMode(): Promise<void> {
  if (isElectronAuthAvailable() && window.electronAPI) {
    try {
      await window.electronAPI.auth.signOut();
    } catch {
      // Always finish local cleanup
    }
  }
  clearSessionMemory();
  try {
    await signOutUser();
  } catch {
    // Ignore Firebase signOut failure if desktop session was standalone
  }
}

export async function reopenPendingDesktopAuth(): Promise<boolean> {
  if (!isElectronAuthAvailable() || !window.electronAPI) return false;
  return await window.electronAPI.auth.reopenPendingAuth();
}

export async function cancelPendingDesktopAuth(): Promise<void> {
  if (!isElectronAuthAvailable() || !window.electronAPI) return;
  await window.electronAPI.auth.cancelPendingAuth();
}

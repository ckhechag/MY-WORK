import { User } from '../types';
import {
  BASE_SCOPES,
  CALENDAR_EVENTS_SCOPE,
  DRIVE_FILE_SCOPE,
  clearSessionMemory,
  getAccessToken,
  getGrantedScopes,
  hasGrantedScope,
  setAccessToken,
  setGrantedScopes,
  signInWithGoogleCredential,
  signInWithGoogleScopes,
  signOutUser,
} from './firebaseService';

export { BASE_SCOPES, DRIVE_FILE_SCOPE, CALENDAR_EVENTS_SCOPE };

export interface DualAuthResult {
  user: User;
  accessToken: string | null;
  grantedScopes: string[];
}

export interface DualAuthError {
  cancelled?: boolean;
  code?: string;
  message: string;
}

export function isElectronAuthAvailable(): boolean {
  return Boolean(window.electronAPI?.isElectron && window.electronAPI?.auth);
}

/**
 * Step 1: Basic Sign-In (openid email profile ONLY).
 * - Electron (.exe): RFC 8252 System Browser + Loopback (127.0.0.1:0) + PKCE S256 -> Firebase signInWithCredential
 * - Web: Firebase Auth signInWithPopup (GoogleAuthProvider)
 */
export async function signInWithGoogleDualMode(): Promise<DualAuthResult> {
  if (isElectronAuthAvailable() && window.electronAPI) {
    const res = await window.electronAPI.auth.signIn({
      scopes: BASE_SCOPES,
      prompt: 'select_account',
    });

    if (!res.ok) {
      const err: DualAuthError = {
        cancelled: Boolean(res.cancelled),
        code: res.code,
        message: res.error || 'Không thể hoàn tất đăng nhập Google.',
      };
      throw err;
    }

    const bridged = await signInWithGoogleCredential(
      res.idToken,
      res.accessToken,
      res.grantedScopes
    );
    return bridged;
  }

  // Standard Web flow (basic scopes only)
  return await signInWithGoogleScopes(BASE_SCOPES, 'select_account');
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
    if (!res.ok) {
      const err: DualAuthError = {
        cancelled: Boolean(res.cancelled),
        code: res.code,
        message: res.error || 'Chưa được cấp thêm quyền truy cập Google.',
      };
      throw err;
    }

    if (res.accessToken) setAccessToken(res.accessToken);
    if (res.grantedScopes?.length) setGrantedScopes(res.grantedScopes);

    // Refresh Firebase session if idToken was returned
    if (res.idToken || res.accessToken) {
      return await signInWithGoogleCredential(res.idToken, res.accessToken, res.grantedScopes);
    }

    throw {
      code: 'MISSING_TOKEN',
      message: 'Không nhận được mã xác thực sau khi cấp quyền.',
    } satisfies DualAuthError;
  }

  // Standard Web incremental authorization
  return await signInWithGoogleScopes(safeScopes, 'consent');
}

/**
 * Returns a valid access token for the required scope.
 * - If interactive=false: refreshes silently via OS-encrypted refresh_token on Electron (zero browser pop-ups).
 * - If interactive=true: opens Incremental Authorization when the required scope has not been granted yet.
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
 * Restores Electron OAuth granted scopes & silent Drive/Calendar readiness on boot without opening a browser.
 */
export async function restoreDesktopAuthSilently(): Promise<{
  isSignedIn: boolean;
  grantedScopes: string[];
  hasDriveAccess: boolean;
  hasCalendarAccess: boolean;
  secureStorageAvailable: boolean;
}> {
  if (!isElectronAuthAvailable() || !window.electronAPI) {
    const scopes = getGrantedScopes();
    return {
      isSignedIn: false,
      grantedScopes: scopes,
      hasDriveAccess: Boolean(getAccessToken() && scopes.includes(DRIVE_FILE_SCOPE)),
      hasCalendarAccess: Boolean(getAccessToken() && scopes.includes(CALENDAR_EVENTS_SCOPE)),
      secureStorageAvailable: false,
    };
  }

  const status = await window.electronAPI.auth.getAuthStatus();
  if (status.grantedScopes?.length) {
    setGrantedScopes(status.grantedScopes);
  }

  let hasDriveAccess = false;
  let hasCalendarAccess = false;

  if (status.hasRefreshToken && status.grantedScopes.includes(DRIVE_FILE_SCOPE)) {
    const refreshed = await window.electronAPI.auth.getValidAccessToken(DRIVE_FILE_SCOPE);
    if (refreshed.ok && refreshed.accessToken) {
      setAccessToken(refreshed.accessToken);
      hasDriveAccess = true;
      hasCalendarAccess = refreshed.grantedScopes.includes(CALENDAR_EVENTS_SCOPE);
      if (refreshed.idToken) {
        try {
          await signInWithGoogleCredential(refreshed.idToken, refreshed.accessToken, refreshed.grantedScopes);
        } catch {
          // Keep existing Firebase session if already signed in
        }
      }
    }
  } else if (status.hasRefreshToken && status.grantedScopes.includes(CALENDAR_EVENTS_SCOPE)) {
    const refreshed = await window.electronAPI.auth.getValidAccessToken(CALENDAR_EVENTS_SCOPE);
    if (refreshed.ok && refreshed.accessToken) {
      setAccessToken(refreshed.accessToken);
      hasCalendarAccess = true;
    }
  }

  return {
    isSignedIn: status.isSignedIn,
    grantedScopes: status.grantedScopes || [],
    hasDriveAccess,
    hasCalendarAccess,
    secureStorageAvailable: status.secureStorageAvailable,
  };
}

export async function signOutGoogleDualMode(): Promise<void> {
  if (isElectronAuthAvailable() && window.electronAPI) {
    try {
      await window.electronAPI.auth.signOut();
    } catch {
      // Always finish Firebase sign out
    }
  }
  clearSessionMemory();
  await signOutUser();
}

export async function reopenPendingDesktopAuth(): Promise<boolean> {
  if (!isElectronAuthAvailable() || !window.electronAPI) return false;
  return await window.electronAPI.auth.reopenPendingAuth();
}

export async function cancelPendingDesktopAuth(): Promise<void> {
  if (!isElectronAuthAvailable() || !window.electronAPI) return;
  await window.electronAPI.auth.cancelPendingAuth();
}

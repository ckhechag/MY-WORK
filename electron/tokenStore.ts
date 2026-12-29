import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredUserProfile {
  id: string;
  name: string;
  email: string;
  picture: string;
}

export interface StoredAuthSession {
  userProfile?: StoredUserProfile;
  refreshToken: string;
  accessToken?: string;
  idToken?: string;
  expiresAt?: number;
  grantedScopes: string[];
  accountEmail?: string;
  accountName?: string;
  accountPicture?: string;
  signedInAt?: number;
  updatedAt: number;
}

const SESSION_FILENAME = 'auth-session.enc';

// Fallback strictly in-memory if OS encryption (DPAPI/Keychain) is unavailable
let memoryOnlySession: StoredAuthSession | null = null;

function getSessionPath(): string {
  return path.join(app.getPath('userData'), SESSION_FILENAME);
}

function normalizeScopes(scopes: string[]): string[] {
  return Array.from(
    new Set(
      scopes
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    )
  );
}

export function isSecureStorageAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

export function saveAuthSession(session: StoredAuthSession): void {
  const clean: StoredAuthSession = {
    userProfile: session.userProfile
      ? {
          id: session.userProfile.id,
          name: session.userProfile.name,
          email: session.userProfile.email,
          picture: session.userProfile.picture,
        }
      : undefined,
    refreshToken: typeof session.refreshToken === 'string' ? session.refreshToken : '',
    accessToken: typeof session.accessToken === 'string' ? session.accessToken : undefined,
    idToken: typeof session.idToken === 'string' ? session.idToken : undefined,
    expiresAt: typeof session.expiresAt === 'number' ? session.expiresAt : undefined,
    grantedScopes: normalizeScopes(session.grantedScopes || []),
    accountEmail: session.userProfile?.email || session.accountEmail,
    accountName: session.userProfile?.name || session.accountName,
    accountPicture: session.userProfile?.picture || session.accountPicture,
    signedInAt: typeof session.signedInAt === 'number' ? session.signedInAt : Date.now(),
    updatedAt: Date.now(),
  };

  if (!isSecureStorageAvailable()) {
    memoryOnlySession = clean;
    return;
  }

  try {
    const serialized = JSON.stringify(clean);
    const encrypted = safeStorage.encryptString(serialized);
    const targetPath = getSessionPath();
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, encrypted, { mode: 0o600 });
    memoryOnlySession = null;
  } catch {
    // Never fall back to plaintext on disk
    memoryOnlySession = clean;
  }
}

export function loadAuthSession(): StoredAuthSession | null {
  if (memoryOnlySession) {
    return memoryOnlySession;
  }

  if (!isSecureStorageAvailable()) {
    return null;
  }

  const targetPath = getSessionPath();
  if (!fs.existsSync(targetPath)) {
    return null;
  }

  try {
    const encrypted = fs.readFileSync(targetPath);
    if (!encrypted || encrypted.length === 0) return null;
    const decrypted = safeStorage.decryptString(encrypted);
    const parsed = JSON.parse(decrypted) as Partial<StoredAuthSession>;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const hasRefresh = typeof parsed.refreshToken === 'string' && parsed.refreshToken.length > 0;
    const hasAccess = typeof parsed.accessToken === 'string' && parsed.accessToken.length > 0;
    const hasProfile = Boolean(parsed.userProfile?.id || parsed.accountEmail);
    if (!hasRefresh && !hasAccess && !hasProfile) {
      return null;
    }

    const userProfile: StoredUserProfile | undefined = parsed.userProfile
      ? {
          id: typeof parsed.userProfile.id === 'string' ? parsed.userProfile.id : '',
          name: typeof parsed.userProfile.name === 'string' ? parsed.userProfile.name : 'Người dùng Google',
          email: typeof parsed.userProfile.email === 'string' ? parsed.userProfile.email : '',
          picture: typeof parsed.userProfile.picture === 'string' ? parsed.userProfile.picture : '',
        }
      : parsed.accountEmail
      ? {
          id: parsed.accountEmail,
          name: typeof parsed.accountName === 'string' && parsed.accountName
            ? parsed.accountName
            : parsed.accountEmail.split('@')[0],
          email: parsed.accountEmail,
          picture: typeof parsed.accountPicture === 'string' ? parsed.accountPicture : '',
        }
      : undefined;

    return {
      userProfile,
      refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : '',
      accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : undefined,
      idToken: typeof parsed.idToken === 'string' ? parsed.idToken : undefined,
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : undefined,
      grantedScopes: Array.isArray(parsed.grantedScopes)
        ? normalizeScopes(parsed.grantedScopes.filter((s): s is string => typeof s === 'string'))
        : [],
      accountEmail: userProfile?.email || (typeof parsed.accountEmail === 'string' ? parsed.accountEmail : undefined),
      accountName: userProfile?.name || (typeof parsed.accountName === 'string' ? parsed.accountName : undefined),
      accountPicture: userProfile?.picture || (typeof parsed.accountPicture === 'string' ? parsed.accountPicture : undefined),
      signedInAt: typeof parsed.signedInAt === 'number' ? parsed.signedInAt : (typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now()),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearAuthSession(): void {
  memoryOnlySession = null;
  try {
    const targetPath = getSessionPath();
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
  } catch {
    // ignore unlink errors
  }
}

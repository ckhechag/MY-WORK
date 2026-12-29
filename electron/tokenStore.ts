import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredAuthSession {
  refreshToken: string;
  grantedScopes: string[];
  accountEmail?: string;
  accountName?: string;
  accountPicture?: string;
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
    refreshToken: session.refreshToken,
    grantedScopes: normalizeScopes(session.grantedScopes),
    accountEmail: session.accountEmail,
    accountName: session.accountName,
    accountPicture: session.accountPicture,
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
    if (!parsed || typeof parsed.refreshToken !== 'string' || !parsed.refreshToken) {
      return null;
    }
    return {
      refreshToken: parsed.refreshToken,
      grantedScopes: Array.isArray(parsed.grantedScopes)
        ? normalizeScopes(parsed.grantedScopes.filter((s): s is string => typeof s === 'string'))
        : [],
      accountEmail: typeof parsed.accountEmail === 'string' ? parsed.accountEmail : undefined,
      accountName: typeof parsed.accountName === 'string' ? parsed.accountName : undefined,
      accountPicture: typeof parsed.accountPicture === 'string' ? parsed.accountPicture : undefined,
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

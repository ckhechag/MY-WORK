import { app, BrowserWindow, dialog, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

declare const __EMBEDDED_GOOGLE_DESKTOP_CLIENT_ID__: string | undefined;
declare const __EMBEDDED_GOOGLE_DESKTOP_CLIENT_SECRET__: string | undefined;

export type OAuthConfigSource = 'user_saved' | 'embedded' | 'env' | 'none';

export interface ResolvedGoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  source: OAuthConfigSource;
}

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

interface StoredOAuthConfig {
  clientId: string;
  clientSecret: string;
  updatedAt: number;
}

const CONFIG_FILENAME = 'google-oauth-config.enc';
const CLIENT_ID_SUFFIX = '.apps.googleusercontent.com';

// Fallback strictly in-memory when OS encryption (DPAPI/Keychain) is unavailable
let memoryOnlyUserConfig: StoredOAuthConfig | null = null;
let envFallbackLoaded = false;

function getConfigPath(): string {
  return path.join(app.getPath('userData'), CONFIG_FILENAME);
}

function isEncryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function cleanValue(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n]+/g, '').trim();
}

export function validateGoogleClientId(clientId: string): string | null {
  const cleaned = cleanValue(clientId);
  if (!cleaned) {
    return 'Vui lòng nhập Google OAuth Client ID.';
  }
  if (!cleaned.endsWith(CLIENT_ID_SUFFIX)) {
    return 'Client ID không đúng định dạng (phải kết thúc bằng .apps.googleusercontent.com).';
  }
  if (/\s/.test(cleaned)) {
    return 'Client ID không được chứa khoảng trắng.';
  }
  return null;
}

export function maskClientId(clientId: string): string {
  const cleaned = cleanValue(clientId);
  if (!cleaned) return '';
  const suffixIdx = cleaned.indexOf(CLIENT_ID_SUFFIX);
  if (suffixIdx <= 10) {
    return cleaned.slice(0, 6) + '...' + CLIENT_ID_SUFFIX;
  }
  const head = cleaned.slice(0, 8);
  const tail = cleaned.slice(suffixIdx - 4, suffixIdx);
  return `${head}...${tail}${CLIENT_ID_SUFFIX}`;
}

function parseDotEnvFile(filePath: string): void {
  if (!filePath || !fs.existsSync(filePath)) return;
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let value = line.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1).trim();
      }
      if (!(key in process.env) || !process.env[key]) {
        process.env[key] = value;
      }
    }
  } catch {
    // ignore unreadable .env files
  }
}

function ensureRuntimeEnvLoaded(): void {
  if (envFallbackLoaded) return;
  envFallbackLoaded = true;
  const candidates: string[] = [path.join(process.cwd(), '.env')];
  try {
    candidates.push(path.join(app.getPath('userData'), '.env'));
  } catch {
    // ignore
  }
  try {
    candidates.push(path.join(path.dirname(app.getPath('exe')), '.env'));
  } catch {
    // ignore
  }
  try {
    candidates.push(path.join(app.getAppPath(), '.env'));
  } catch {
    // ignore
  }
  for (const p of candidates) {
    parseDotEnvFile(p);
  }
}

function loadUserSavedConfig(): StoredOAuthConfig | null {
  if (memoryOnlyUserConfig) {
    return memoryOnlyUserConfig;
  }

  if (!isEncryptionAvailable()) {
    return null;
  }

  const filePath = getConfigPath();
  if (!fs.existsSync(filePath)) {
    return null;
  }

  try {
    const encrypted = fs.readFileSync(filePath);
    if (!encrypted || encrypted.length === 0) return null;
    const decrypted = safeStorage.decryptString(encrypted);
    const parsed = JSON.parse(decrypted) as Partial<StoredOAuthConfig>;
    const clientId = cleanValue(parsed.clientId);
    const clientSecret = cleanValue(parsed.clientSecret);
    if (!clientId || validateGoogleClientId(clientId)) {
      return null;
    }
    return {
      clientId,
      clientSecret,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function hasUserSavedConfigFile(): boolean {
  if (memoryOnlyUserConfig) return true;
  try {
    return fs.existsSync(getConfigPath());
  } catch {
    return false;
  }
}

function getEmbeddedConfig(): { clientId: string; clientSecret: string } {
  const clientId =
    typeof __EMBEDDED_GOOGLE_DESKTOP_CLIENT_ID__ === 'string'
      ? cleanValue(__EMBEDDED_GOOGLE_DESKTOP_CLIENT_ID__)
      : '';
  const clientSecret =
    typeof __EMBEDDED_GOOGLE_DESKTOP_CLIENT_SECRET__ === 'string'
      ? cleanValue(__EMBEDDED_GOOGLE_DESKTOP_CLIENT_SECRET__)
      : '';
  return { clientId, clientSecret };
}

/**
 * Resolves Google Desktop OAuth configuration with 3-tier priority:
 * 1. User-saved encrypted config (safeStorage -> google-oauth-config.enc)
 * 2. Build-time embedded config (esbuild define from GitHub Secrets / CI env)
 * 3. Runtime environment variables / local .env files
 */
export function resolveGoogleOAuthConfig(): ResolvedGoogleOAuthConfig {
  // Tier 1: User-saved encrypted override
  const userSaved = loadUserSavedConfig();
  if (userSaved && userSaved.clientId) {
    return {
      clientId: userSaved.clientId,
      clientSecret: userSaved.clientSecret,
      source: 'user_saved',
    };
  }

  // Tier 2: Build-time embedded config (injected via esbuild define)
  const embedded = getEmbeddedConfig();
  if (embedded.clientId && !validateGoogleClientId(embedded.clientId)) {
    return {
      clientId: embedded.clientId,
      clientSecret: embedded.clientSecret,
      source: 'embedded',
    };
  }

  // Tier 3: Runtime process.env & local .env fallback
  ensureRuntimeEnvLoaded();
  const envClientId = cleanValue(process.env.GOOGLE_DESKTOP_CLIENT_ID);
  const envClientSecret = cleanValue(process.env.GOOGLE_DESKTOP_CLIENT_SECRET);
  if (envClientId && !validateGoogleClientId(envClientId)) {
    return {
      clientId: envClientId,
      clientSecret: envClientSecret,
      source: 'env',
    };
  }

  return {
    clientId: '',
    clientSecret: '',
    source: 'none',
  };
}

export function getOAuthConfigStatus(): OAuthConfigStatus {
  const resolved = resolveGoogleOAuthConfig();
  return {
    isConfigured: Boolean(resolved.clientId),
    source: resolved.source,
    maskedClientId: resolved.clientId ? maskClientId(resolved.clientId) : undefined,
    hasClientSecret: Boolean(resolved.clientSecret),
    hasUserOverride: hasUserSavedConfigFile(),
    secureStorageAvailable: isEncryptionAvailable(),
  };
}

export function saveUserOAuthConfig(input: {
  clientId: string;
  clientSecret?: string;
}): OAuthConfigMutationResult {
  const clientId = cleanValue(input?.clientId);
  const clientSecret = cleanValue(input?.clientSecret);

  const validationError = validateGoogleClientId(clientId);
  if (validationError) {
    return {
      ok: false,
      error: validationError,
      status: getOAuthConfigStatus(),
    };
  }

  const record: StoredOAuthConfig = {
    clientId,
    clientSecret,
    updatedAt: Date.now(),
  };

  if (!isEncryptionAvailable()) {
    memoryOnlyUserConfig = record;
    return {
      ok: true,
      status: getOAuthConfigStatus(),
    };
  }

  try {
    const serialized = JSON.stringify(record);
    const encrypted = safeStorage.encryptString(serialized);
    const filePath = getConfigPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, encrypted, { mode: 0o600 });
    memoryOnlyUserConfig = null;
    return {
      ok: true,
      status: getOAuthConfigStatus(),
    };
  } catch {
    return {
      ok: false,
      error: 'Không thể lưu cấu hình mã hóa trên hệ điều hành.',
      status: getOAuthConfigStatus(),
    };
  }
}

export async function importOAuthJsonFile(
  parentWindow: BrowserWindow | null
): Promise<OAuthConfigMutationResult> {
  const dialogOptions: Electron.OpenDialogOptions = {
    title: 'Chọn tệp JSON OAuth Client từ Google Cloud Console',
    properties: ['openFile'],
    filters: [{ name: 'Google OAuth JSON', extensions: ['json'] }],
  };

  const result = parentWindow && !parentWindow.isDestroyed()
    ? await dialog.showOpenDialog(parentWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || !result.filePaths?.[0]) {
    return {
      ok: false,
      cancelled: true,
      status: getOAuthConfigStatus(),
    };
  }

  const selectedPath = result.filePaths[0];
  try {
    const raw = fs.readFileSync(selectedPath, 'utf-8');
    const parsed = JSON.parse(raw) as {
      installed?: { client_id?: string; client_secret?: string };
      web?: { client_id?: string; client_secret?: string };
    };

    const block = parsed.installed || parsed.web;
    if (!block?.client_id) {
      return {
        ok: false,
        error:
          'Tệp JSON không chứa thông tin OAuth Client hợp lệ (thiếu trường installed.client_id hoặc web.client_id).',
        status: getOAuthConfigStatus(),
      };
    }

    return saveUserOAuthConfig({
      clientId: block.client_id,
      clientSecret: block.client_secret || '',
    });
  } catch {
    return {
      ok: false,
      error: 'Không thể đọc hoặc phân tích tệp JSON. Vui lòng chọn đúng tệp client_secret_*.json tải từ Google Cloud Console.',
      status: getOAuthConfigStatus(),
    };
  }
}

export function resetUserOAuthConfig(): OAuthConfigMutationResult {
  memoryOnlyUserConfig = null;
  try {
    const filePath = getConfigPath();
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    return {
      ok: false,
      error: 'Không thể xóa tệp cấu hình người dùng.',
      status: getOAuthConfigStatus(),
    };
  }
  return {
    ok: true,
    status: getOAuthConfigStatus(),
  };
}

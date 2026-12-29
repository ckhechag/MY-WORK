import { app, BrowserWindow, ipcMain, shell } from 'electron';
import crypto from 'node:crypto';
import http from 'node:http';
import {
  clearAuthSession,
  isSecureStorageAvailable,
  loadAuthSession,
  saveAuthSession,
  StoredUserProfile,
} from './tokenStore';
import {
  getOAuthConfigStatus,
  importOAuthJsonFile,
  resetUserOAuthConfig,
  resolveGoogleOAuthConfig,
  saveUserOAuthConfig,
} from './oauthConfig';

export const BASE_SCOPES = ['openid', 'email', 'profile'];
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const CALENDAR_EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo';

const CALLBACK_PATH = '/oauth/callback';
const AUTH_TIMEOUT_MS = 180_000; // 180 seconds
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000; // Refresh if < 5 minutes remaining

export interface AuthAccountInfo {
  id?: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface ElectronUserProfile extends StoredUserProfile {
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
  account?: AuthAccountInfo;
  user?: ElectronUserProfile;
}

export interface ElectronAuthStatus {
  isSignedIn: boolean;
  hasRefreshToken: boolean;
  grantedScopes: string[];
  expiresAt: number | null;
  account?: AuthAccountInfo;
  user?: ElectronUserProfile;
  isConfigured: boolean;
  secureStorageAvailable: boolean;
}

interface PendingAuthFlow {
  server: http.Server;
  timer: NodeJS.Timeout;
  authUrl: string;
  cancel: (reason?: string) => void;
}

interface MemoryTokenCache {
  accessToken: string;
  idToken?: string;
  expiresAt: number;
  grantedScopes: string[];
  account?: AuthAccountInfo;
}

let pendingFlow: PendingAuthFlow | null = null;
let tokenCache: MemoryTokenCache | null = null;

function getDesktopClientConfig(): { clientId: string; clientSecret: string } {
  const resolved = resolveGoogleOAuthConfig();
  return {
    clientId: resolved.clientId,
    clientSecret: resolved.clientSecret,
  };
}

function generateCodeVerifier(): string {
  // 64 bytes -> 86 base64url chars (within RFC 7636 43-128 range)
  return crypto.randomBytes(64).toString('base64url');
}

function generateCodeChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

function generateState(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mergeScopes(...lists: Array<string[] | undefined>): string[] {
  const set = new Set<string>();
  for (const list of lists) {
    if (!list) continue;
    for (const s of list) {
      const clean = s.trim();
      if (clean && clean !== 'https://www.googleapis.com/auth/drive') {
        set.add(clean);
      }
    }
  }
  return Array.from(set);
}

function sanitizeRequestedScopes(scopes?: string[]): string[] {
  const merged = mergeScopes(BASE_SCOPES, scopes);
  // Explicitly disallow restricted full Drive scope
  return merged.filter((s) => s !== 'https://www.googleapis.com/auth/drive');
}

function buildCallbackHtml(options: {
  success: boolean;
  title: string;
  message: string;
}): string {
  const safeTitle = escapeHtml(options.title);
  const safeMessage = escapeHtml(options.message);
  const accent = options.success ? '#15803d' : '#C1272D';
  const icon = options.success ? '&#10003;' : '!';
  const autoCloseScript = options.success
    ? '<script>setTimeout(function(){try{window.close();}catch(e){}},2000);</script>'
    : '';
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle} - MY WORK</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F4F6F9;font-family:"Segoe UI",system-ui,-apple-system,sans-serif;color:#0f172a;padding:24px;}
    .card{max-width:460px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:18px;box-shadow:0 12px 32px rgba(15,23,42,.08);overflow:hidden;text-align:center;}
    .bar{height:6px;background:#C1272D;}
    .body{padding:36px 28px 32px;}
    .badge{width:56px;height:56px;border-radius:50%;margin:0 auto 18px;display:flex;align-items:center;justify-content:center;background:${accent};color:#fff;font-size:26px;font-weight:700;}
    .brand{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:800;letter-spacing:.08em;color:#C1272D;margin-bottom:14px;}
    h1{font-size:20px;margin:0 0 10px;line-height:1.35;}
    p{font-size:14px;color:#475569;line-height:1.6;margin:0 0 22px;}
    .hint{font-size:12px;color:#94a3b8;}
  </style>
</head>
<body>
  <div class="card">
    <div class="bar"></div>
    <div class="body">
      <div class="brand">MY WORK DESKTOP</div>
      <div class="badge">${icon}</div>
      <h1>${safeTitle}</h1>
      <p>${safeMessage}</p>
      <div class="hint">${options.success ? 'Tab này sẽ tự đóng sau 2 giây hoặc bạn có thể đóng thủ công.' : 'Bạn có thể đóng tab trình duyệt này và quay lại MY WORK.'}</div>
    </div>
  </div>
  ${autoCloseScript}
</body>
</html>`;
}

function focusMainWindow(getMainWindow: () => BrowserWindow | null): void {
  const win = getMainWindow();
  if (!win || win.isDestroyed()) return;
  const wasPinned = win.isAlwaysOnTop();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  // Briefly elevate above Chrome on Windows so the user immediately sees MY WORK logged in
  try {
    win.setAlwaysOnTop(true, 'floating');
    setTimeout(() => {
      if (!win.isDestroyed()) {
        win.setAlwaysOnTop(wasPinned, 'floating');
      }
    }, 300);
  } catch {
    // ignore platform focus errors
  }
}

function closePendingFlow(): void {
  if (!pendingFlow) return;
  const active = pendingFlow;
  pendingFlow = null;
  clearTimeout(active.timer);
  try {
    active.server.closeAllConnections?.();
    active.server.close();
  } catch {
    // ignore
  }
}

export function cancelPendingGoogleAuth(): void {
  if (!pendingFlow) return;
  const active = pendingFlow;
  active.cancel('cancelled');
}

async function fetchUserInfo(accessToken: string): Promise<AuthAccountInfo | undefined> {
  try {
    const res = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };
    return {
      id: data.sub,
      email: data.email,
      name: data.name,
      picture: data.picture,
    };
  } catch {
    return undefined;
  }
}

function decodeIdTokenProfile(idToken?: string): AuthAccountInfo | undefined {
  if (!idToken) return undefined;
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3) return undefined;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };
    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      picture: payload.picture,
    };
  } catch {
    return undefined;
  }
}

function buildUserProfile(
  info: AuthAccountInfo | undefined,
  fallback: StoredUserProfile | undefined,
  accessToken?: string
): ElectronUserProfile {
  const email = info?.email || fallback?.email || '';
  const id = info?.id || fallback?.id || email || 'google_user';
  const name =
    info?.name ||
    fallback?.name ||
    (email ? email.split('@')[0] : 'Người dùng Google');
  const picture = info?.picture || fallback?.picture || '';
  return {
    id,
    name,
    email,
    picture,
    accessToken,
  };
}

interface TokenEndpointResponse {
  access_token?: string;
  id_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function exchangeCodeForTokens(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<TokenEndpointResponse> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
    grant_type: 'authorization_code',
  });
  if (params.clientSecret) {
    body.set('client_secret', params.clientSecret);
  }

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  return (await res.json()) as TokenEndpointResponse;
}

export async function refreshAccessTokenSilently(
  requiredScope?: string
): Promise<{
  ok: boolean;
  accessToken?: string;
  idToken?: string;
  expiresAt?: number;
  grantedScopes: string[];
  account?: AuthAccountInfo;
  error?: string;
}> {
  const existingSession = loadAuthSession();
  const knownScopes = mergeScopes(tokenCache?.grantedScopes, existingSession?.grantedScopes);

  // If a specific scope is requested and the user hasn't granted it yet, do not fail noisily
  if (requiredScope && !knownScopes.includes(requiredScope)) {
    return {
      ok: false,
      grantedScopes: knownScopes,
      error: 'MISSING_SCOPE',
    };
  }

  // Return cached access token if it still has > 5 minutes left
  if (tokenCache && tokenCache.expiresAt - Date.now() > TOKEN_REFRESH_MARGIN_MS) {
    if (!requiredScope || tokenCache.grantedScopes.includes(requiredScope)) {
      return {
        ok: true,
        accessToken: tokenCache.accessToken,
        idToken: tokenCache.idToken,
        expiresAt: tokenCache.expiresAt,
        grantedScopes: tokenCache.grantedScopes,
        account: tokenCache.account,
      };
    }
  }

  if (!existingSession?.refreshToken) {
    return {
      ok: false,
      grantedScopes: knownScopes,
      error: 'NO_REFRESH_TOKEN',
    };
  }

  const { clientId, clientSecret } = getDesktopClientConfig();
  if (!clientId) {
    return {
      ok: false,
      grantedScopes: knownScopes,
      error: 'NOT_CONFIGURED',
    };
  }

  try {
    const body = new URLSearchParams({
      refresh_token: existingSession.refreshToken,
      client_id: clientId,
      grant_type: 'refresh_token',
    });
    if (clientSecret) {
      body.set('client_secret', clientSecret);
    }

    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as TokenEndpointResponse;

    if (!res.ok || !data.access_token) {
      if (data.error === 'invalid_grant') {
        tokenCache = null;
        clearAuthSession();
      }
      return {
        ok: false,
        grantedScopes: [],
        error: data.error || 'REFRESH_FAILED',
      };
    }

    const returnedScopes = data.scope ? data.scope.split(/\s+/) : [];
    const grantedScopes = mergeScopes(existingSession.grantedScopes, returnedScopes);
    const expiresAt = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    const userInfo =
      (await fetchUserInfo(data.access_token)) ||
      decodeIdTokenProfile(data.id_token) ||
      existingSession.userProfile || {
        id: existingSession.accountEmail,
        email: existingSession.accountEmail,
        name: existingSession.accountName,
        picture: existingSession.accountPicture,
      };
    const userProfile = buildUserProfile(userInfo, existingSession.userProfile, data.access_token);
    const account: AuthAccountInfo = {
      id: userProfile.id,
      email: userProfile.email,
      name: userProfile.name,
      picture: userProfile.picture,
    };

    tokenCache = {
      accessToken: data.access_token,
      idToken: data.id_token || existingSession.idToken,
      expiresAt,
      grantedScopes,
      account,
    };

    saveAuthSession({
      userProfile: {
        id: userProfile.id,
        name: userProfile.name,
        email: userProfile.email,
        picture: userProfile.picture,
      },
      refreshToken: data.refresh_token || existingSession.refreshToken,
      accessToken: data.access_token,
      idToken: data.id_token || existingSession.idToken,
      expiresAt,
      grantedScopes,
      updatedAt: Date.now(),
    });

    if (requiredScope && !grantedScopes.includes(requiredScope)) {
      return {
        ok: false,
        grantedScopes,
        account,
        error: 'MISSING_SCOPE',
      };
    }

    return {
      ok: true,
      accessToken: data.access_token,
      idToken: data.id_token || existingSession.idToken,
      expiresAt,
      grantedScopes,
      account,
    };
  } catch (err) {
    return {
      ok: false,
      grantedScopes: knownScopes,
      error: err instanceof Error ? err.message : 'NETWORK_ERROR',
    };
  }
}

export async function startGoogleOAuthLoopback(
  getMainWindow: () => BrowserWindow | null,
  options?: { scopes?: string[]; prompt?: 'select_account' | 'consent' }
): Promise<ElectronAuthResult> {
  const { clientId, clientSecret } = getDesktopClientConfig();
  if (!clientId) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      error:
        'Chưa cấu hình Google OAuth Desktop Client. Nhấn "Cấu hình Google ngay" để chọn tệp JSON từ Google Cloud Console hoặc nhập Client ID trực tiếp.',
      grantedScopes: [],
    };
  }

  // Cancel any previous pending auth attempt cleanly
  cancelPendingGoogleAuth();

  const existingSession = loadAuthSession();
  const requestedScopes = sanitizeRequestedScopes(
    mergeScopes(existingSession?.grantedScopes, options?.scopes)
  );
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);
  const state = generateState();

  const hasRefreshToken = Boolean(existingSession?.refreshToken);
  const promptValue = options?.prompt ?? (hasRefreshToken ? 'select_account' : 'consent');

  return await new Promise<ElectronAuthResult>((resolve) => {
    let settled = false;
    const finish = (result: ElectronAuthResult) => {
      if (settled) return;
      settled = true;
      closePendingFlow();
      resolve(result);
    };

    const server = http.createServer(async (req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== CALLBACK_PATH) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const returnedError = reqUrl.searchParams.get('error');
      const returnedState = reqUrl.searchParams.get('state') || '';
      const returnedCode = reqUrl.searchParams.get('code') || '';

      if (returnedError === 'access_denied') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          buildCallbackHtml({
            success: false,
            title: 'Bạn đã hủy đăng nhập Google',
            message: 'Không có thay đổi nào được thực hiện đối với tài khoản của bạn.',
          })
        );
        focusMainWindow(getMainWindow);
        finish({
          ok: false,
          cancelled: true,
          code: 'access_denied',
          error: 'Bạn đã hủy đăng nhập Google.',
          grantedScopes: existingSession?.grantedScopes || [],
        });
        return;
      }

      if (returnedError) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          buildCallbackHtml({
            success: false,
            title: 'Không thể hoàn tất đăng nhập',
            message: `Google trả về mã lỗi: ${returnedError}`,
          })
        );
        focusMainWindow(getMainWindow);
        finish({
          ok: false,
          code: returnedError,
          error: `Google trả về lỗi xác thực (${returnedError}).`,
          grantedScopes: existingSession?.grantedScopes || [],
        });
        return;
      }

      if (!returnedState || !timingSafeEqualStr(returnedState, state)) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          buildCallbackHtml({
            success: false,
            title: 'Yêu cầu xác thực không hợp lệ',
            message: 'Mã bảo mật CSRF (state) không khớp. Vui lòng thử đăng nhập lại từ MY WORK.',
          })
        );
        focusMainWindow(getMainWindow);
        finish({
          ok: false,
          code: 'INVALID_STATE',
          error: 'Mã bảo mật state không khớp. Đã hủy phiên xác thực để đảm bảo an toàn.',
          grantedScopes: existingSession?.grantedScopes || [],
        });
        return;
      }

      if (!returnedCode) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          buildCallbackHtml({
            success: false,
            title: 'Thiếu mã xác thực Google',
            message: 'Không nhận được authorization code từ Google. Vui lòng thử lại.',
          })
        );
        focusMainWindow(getMainWindow);
        finish({
          ok: false,
          code: 'MISSING_CODE',
          error: 'Thiếu mã xác thực từ Google.',
          grantedScopes: existingSession?.grantedScopes || [],
        });
        return;
      }

      try {
        const address = server.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        const redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`;

        // Step 2: Exchange authorization code for tokens (NEVER send success HTML beforehand)
        const tokenData = await exchangeCodeForTokens({
          code: returnedCode,
          clientId,
          clientSecret,
          redirectUri,
          codeVerifier,
        });

        if (!tokenData.access_token) {
          const reason =
            tokenData.error_description ||
            (tokenData.error === 'invalid_client'
              ? 'Sai GOOGLE_DESKTOP_CLIENT_ID hoặc GOOGLE_DESKTOP_CLIENT_SECRET.'
              : tokenData.error === 'invalid_grant'
              ? 'Mã xác thực đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.'
              : tokenData.error) ||
            'Không nhận được access_token từ Google.';
          throw new Error(reason);
        }

        const returnedScopes = tokenData.scope ? tokenData.scope.split(/\s+/) : [];
        const grantedScopes = mergeScopes(
          existingSession?.grantedScopes,
          returnedScopes,
          BASE_SCOPES
        );
        const expiresAt = Date.now() + (Number(tokenData.expires_in) || 3600) * 1000;

        // Step 3: Fetch Google user profile from oauth2/v3/userinfo (JWT fallback)
        const fetchedInfo = await fetchUserInfo(tokenData.access_token);
        const jwtInfo = decodeIdTokenProfile(tokenData.id_token);
        const mergedInfo: AuthAccountInfo = {
          id: fetchedInfo?.id || jwtInfo?.id,
          name: fetchedInfo?.name || jwtInfo?.name,
          email: fetchedInfo?.email || jwtInfo?.email,
          picture: fetchedInfo?.picture || jwtInfo?.picture,
        };
        const userProfile = buildUserProfile(
          mergedInfo,
          existingSession?.userProfile,
          tokenData.access_token
        );
        const account: AuthAccountInfo = {
          id: userProfile.id,
          name: userProfile.name,
          email: userProfile.email,
          picture: userProfile.picture,
        };
        const refreshTokenToStore = tokenData.refresh_token || existingSession?.refreshToken || '';

        // Step 4: Save full encrypted session via safeStorage
        tokenCache = {
          accessToken: tokenData.access_token,
          idToken: tokenData.id_token,
          expiresAt,
          grantedScopes,
          account,
        };

        saveAuthSession({
          userProfile: {
            id: userProfile.id,
            name: userProfile.name,
            email: userProfile.email,
            picture: userProfile.picture,
          },
          refreshToken: refreshTokenToStore,
          accessToken: tokenData.access_token,
          idToken: tokenData.id_token,
          expiresAt,
          grantedScopes,
          updatedAt: Date.now(),
        });

        // Step 5: Only NOW send success HTML, release port, bring MY WORK to foreground & return profile
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          buildCallbackHtml({
            success: true,
            title: 'Đăng nhập thành công!',
            message:
              'Bạn có thể đóng tab trình duyệt này và quay lại phần mềm MY WORK.',
          })
        );
        focusMainWindow(getMainWindow);
        finish({
          ok: true,
          success: true,
          idToken: tokenData.id_token,
          accessToken: tokenData.access_token,
          expiresAt,
          grantedScopes,
          account,
          user: userProfile,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi đổi mã xác thực lấy token.';
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          buildCallbackHtml({
            success: false,
            title: 'Lỗi kết nối tài khoản Google',
            message: msg,
          })
        );
        focusMainWindow(getMainWindow);
        finish({
          ok: false,
          success: false,
          code: 'TOKEN_EXCHANGE_FAILED',
          error: msg,
          grantedScopes: existingSession?.grantedScopes || [],
        });
      }
    });

    server.on('error', (err) => {
      finish({
        ok: false,
        code: 'SERVER_ERROR',
        error: `Không thể mở cổng nhận phản hồi cục bộ: ${err.message}`,
        grantedScopes: existingSession?.grantedScopes || [],
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        finish({
          ok: false,
          code: 'SERVER_PORT_ERROR',
          error: 'Không thể lấy cổng mạng cục bộ ngẫu nhiên.',
          grantedScopes: existingSession?.grantedScopes || [],
        });
        return;
      }

      const redirectUri = `http://127.0.0.1:${address.port}${CALLBACK_PATH}`;
      const authParams = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: requestedScopes.join(' '),
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        include_granted_scopes: 'true',
        prompt: promptValue,
      });

      const authUrl = `${GOOGLE_AUTH_ENDPOINT}?${authParams.toString()}`;
      const timer = setTimeout(() => {
        finish({
          ok: false,
          cancelled: true,
          code: 'TIMEOUT',
          error: 'Hết thời gian chờ xác nhận trên trình duyệt (180 giây). Vui lòng thử lại.',
          grantedScopes: existingSession?.grantedScopes || [],
        });
      }, AUTH_TIMEOUT_MS);

      pendingFlow = {
        server,
        timer,
        authUrl,
        cancel: () => {
          finish({
            ok: false,
            cancelled: true,
            code: 'CANCELLED',
            error: 'Đã hủy đăng nhập Google.',
            grantedScopes: existingSession?.grantedScopes || [],
          });
        },
      };

      void shell.openExternal(authUrl).catch(() => {
        finish({
          ok: false,
          code: 'BROWSER_OPEN_FAILED',
          error: 'Không thể tự động mở trình duyệt mặc định của hệ thống.',
          grantedScopes: existingSession?.grantedScopes || [],
        });
      });
    });
  });
}

export async function revokeAndSignOutGoogle(): Promise<void> {
  const session = loadAuthSession();
  const tokenToRevoke = session?.refreshToken || tokenCache?.accessToken;

  if (tokenToRevoke) {
    try {
      const body = new URLSearchParams({ token: tokenToRevoke });
      await fetch(GOOGLE_REVOKE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
    } catch {
      // Proceed to clear local session even if offline
    }
  }

  cancelPendingGoogleAuth();
  tokenCache = null;
  clearAuthSession();
}

export async function restoreAuthSession(): Promise<ElectronAuthResult> {
  const session = loadAuthSession();
  if (!session) {
    return {
      ok: false,
      success: false,
      code: 'NO_SESSION',
      grantedScopes: [],
    };
  }

  const knownScopes = mergeScopes(tokenCache?.grantedScopes, session.grantedScopes, BASE_SCOPES);
  const now = Date.now();
  const cachedValid =
    tokenCache?.accessToken && tokenCache.expiresAt - now > TOKEN_REFRESH_MARGIN_MS;
  const storedValid =
    session.accessToken &&
    typeof session.expiresAt === 'number' &&
    session.expiresAt - now > TOKEN_REFRESH_MARGIN_MS;

  let accessToken = cachedValid
    ? tokenCache!.accessToken
    : storedValid
    ? session.accessToken
    : undefined;
  let idToken = cachedValid
    ? tokenCache!.idToken || session.idToken
    : session.idToken;
  let expiresAt = cachedValid
    ? tokenCache!.expiresAt
    : session.expiresAt;
  let grantedScopes = knownScopes;
  let account: AuthAccountInfo | undefined = tokenCache?.account || session.userProfile;

  // Refresh silently via refresh_token when token is missing or near expiry
  if (!accessToken && session.refreshToken) {
    const refreshed = await refreshAccessTokenSilently();
    if (refreshed.ok && refreshed.accessToken) {
      accessToken = refreshed.accessToken;
      idToken = refreshed.idToken || idToken;
      expiresAt = refreshed.expiresAt;
      grantedScopes = refreshed.grantedScopes.length ? refreshed.grantedScopes : knownScopes;
      account = refreshed.account || account;
    } else if (refreshed.error === 'invalid_grant') {
      return {
        ok: false,
        success: false,
        code: 'SESSION_EXPIRED',
        error: 'Phiên đăng nhập Google đã hết hạn. Vui lòng đăng nhập lại.',
        grantedScopes: [],
      };
    }
  }

  if (!account?.email && !session.userProfile?.email && !accessToken) {
    return {
      ok: false,
      success: false,
      code: 'NO_SESSION',
      grantedScopes: [],
    };
  }

  const userProfile = buildUserProfile(account, session.userProfile, accessToken);
  if (accessToken && expiresAt) {
    tokenCache = {
      accessToken,
      idToken,
      expiresAt,
      grantedScopes,
      account: {
        id: userProfile.id,
        name: userProfile.name,
        email: userProfile.email,
        picture: userProfile.picture,
      },
    };
  }

  return {
    ok: true,
    success: true,
    user: userProfile,
    account: {
      id: userProfile.id,
      name: userProfile.name,
      email: userProfile.email,
      picture: userProfile.picture,
    },
    idToken,
    accessToken,
    expiresAt,
    grantedScopes,
  };
}

export function getElectronAuthStatus(): ElectronAuthStatus {
  const { clientId } = getDesktopClientConfig();
  const session = loadAuthSession();
  const grantedScopes = mergeScopes(tokenCache?.grantedScopes, session?.grantedScopes);
  const account: AuthAccountInfo | undefined =
    tokenCache?.account ||
    session?.userProfile ||
    (session?.accountEmail
      ? {
          id: session.accountEmail,
          email: session.accountEmail,
          name: session.accountName,
          picture: session.accountPicture,
        }
      : undefined);
  const user =
    account && (account.email || account.id)
      ? buildUserProfile(account, session?.userProfile, tokenCache?.accessToken || session?.accessToken)
      : undefined;

  return {
    isSignedIn: Boolean(
      tokenCache?.accessToken || session?.refreshToken || session?.userProfile?.email
    ),
    hasRefreshToken: Boolean(session?.refreshToken),
    grantedScopes,
    expiresAt: tokenCache?.expiresAt ?? session?.expiresAt ?? null,
    account,
    user,
    isConfigured: Boolean(clientId),
    secureStorageAvailable: isSecureStorageAvailable(),
  };
}

let ipcRegistered = false;

export function registerGoogleAuthIpc(getMainWindow: () => BrowserWindow | null): void {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle(
    'auth:sign-in',
    (_evt, options?: { scopes?: string[]; prompt?: 'select_account' | 'consent' }) =>
      startGoogleOAuthLoopback(getMainWindow, {
        scopes: options?.scopes || BASE_SCOPES,
        prompt: options?.prompt,
      })
  );

  ipcMain.handle('auth:request-additional-scopes', (_evt, scopes: string[]) => {
    const safeList = Array.isArray(scopes)
      ? scopes.filter((s): s is string => typeof s === 'string')
      : [];
    return startGoogleOAuthLoopback(getMainWindow, {
      scopes: safeList,
      prompt: 'consent',
    });
  });

  ipcMain.handle('auth:get-valid-access-token', (_evt, requiredScope?: string) =>
    refreshAccessTokenSilently(typeof requiredScope === 'string' ? requiredScope : undefined)
  );

  ipcMain.handle('auth:reopen-pending', async () => {
    if (pendingFlow?.authUrl) {
      await shell.openExternal(pendingFlow.authUrl);
      return true;
    }
    return false;
  });

  ipcMain.handle('auth:cancel-pending', () => {
    cancelPendingGoogleAuth();
  });

  ipcMain.handle('auth:sign-out', () => revokeAndSignOutGoogle());

  ipcMain.handle('auth:restore-session', () => restoreAuthSession());

  ipcMain.handle('auth:get-status', () => getElectronAuthStatus());

  ipcMain.handle('auth:get-oauth-config-status', () => getOAuthConfigStatus());

  ipcMain.handle(
    'auth:save-oauth-config',
    (_evt, payload: { clientId: string; clientSecret?: string }) =>
      saveUserOAuthConfig({
        clientId: typeof payload?.clientId === 'string' ? payload.clientId : '',
        clientSecret: typeof payload?.clientSecret === 'string' ? payload.clientSecret : '',
      })
  );

  ipcMain.handle('auth:import-oauth-json', () => importOAuthJsonFile(getMainWindow()));

  ipcMain.handle('auth:reset-oauth-config', () => resetUserOAuthConfig());
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Calendar,
  Moon,
  CheckSquare,
  FileText,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Info,
  Pin,
  PinOff,
  RefreshCw,
  Download,
  Settings,
} from 'lucide-react';
import { AppModule, OfficialDocument, Task, User } from './types';
import {
  clearAccessToken,
  deleteOfficialDocumentRecord,
  deleteTaskRecord,
  getGrantedScopes,
  loadOfficialDocuments,
  loadTasks,
  logUserActivity,
  saveOfficialDocument,
  saveTask,
  subscribeToAuth,
} from './services/firebaseService';
import {
  CALENDAR_EVENTS_SCOPE,
  DRIVE_FILE_SCOPE,
  DualAuthError,
  cancelPendingDesktopAuth,
  getValidGoogleAccessToken,
  reopenPendingDesktopAuth,
  requestAdditionalGoogleScopes,
  restoreDesktopAuthSilently,
  signInWithGoogleDualMode,
  signOutGoogleDualMode,
} from './services/authService';
import { driveService } from './services/driveService';
import { VietnameseCalendar } from './components/VietnameseCalendar';
import { KhmerCalendar } from './components/KhmerCalendar';
import { TaskManagement } from './components/TaskManagement';
import { OfficialDocumentManagement } from './components/OfficialDocumentManagement';
import { UpdateModal } from './components/UpdateModal';
import { UpdateToast } from './components/UpdateToast';
import { GoogleAuthWaitingModal, GooglePrivacyModal } from './components/GoogleAuthModals';
import { GoogleOAuthSettingsModal } from './components/GoogleOAuthSettingsModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { JustUpdatedInfo, UpdaterStatusPayload } from './electron';

const GUEST_USER: User = {
  id: 'guest',
  name: 'Khách (Lưu cục bộ)',
  email: '',
  picture: '',
};

interface ToastItem {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
  actionLabel?: string;
  onAction?: () => void;
}

const NAV_ITEMS: Array<{
  id: AppModule;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'calendar_vn', label: 'Lịch Việt', shortLabel: 'Lịch Việt', icon: Calendar },
  { id: 'calendar_khmer', label: 'Lịch Khmer', shortLabel: 'Lịch Khmer', icon: Moon },
  { id: 'tasks', label: 'Quản lý công việc', shortLabel: 'Công việc', icon: CheckSquare },
  { id: 'documents', label: 'Quản lý văn bản', shortLabel: 'Văn bản', icon: FileText },
];

const GoogleLogoSvg = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

function MyWorkApp() {
  const [activeModule, setActiveModule] = useState<AppModule>('calendar_vn');

  const [user, setUser] = useState<User>(GUEST_USER);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [grantedScopes, setGrantedScopes] = useState<string[]>([]);
  const [firebaseSynced, setFirebaseSynced] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [showAuthWaiting, setShowAuthWaiting] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [showOAuthSettings, setShowOAuthSettings] = useState(false);
  const desktopSessionActiveRef = useRef(false);

  const isElectron = Boolean(window.electronAPI?.isElectron || window.electronAPI?.updater);
  const isWindowsElectron = isElectron && window.electronAPI?.platform === 'win32';

  const [tasks, setTasks] = useState<Task[]>([]);
  const [documents, setDocuments] = useState<OfficialDocument[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [dismissedUpdateToast, setDismissedUpdateToast] = useState(false);
  const [isApplyingOta, setIsApplyingOta] = useState(false);
  const [autoApplyCountdown, setAutoApplyCountdown] = useState<number | null>(null);
  const [autoApplyDeferred, setAutoApplyDeferred] = useState(false);
  const [justUpdatedInfo, setJustUpdatedInfo] = useState<JustUpdatedInfo | null>(null);
  const [updaterStatus, setUpdaterStatus] = useState<UpdaterStatusPayload>({
    state: 'idle',
    currentVersion: '1.0.0',
  });

  const notify = useCallback(
    (
      message: string,
      type: 'success' | 'error' | 'info' = 'info',
      action?: { label: string; onClick: () => void }
    ) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [
        ...prev.slice(-3),
        { id, message, type, actionLabel: action?.label, onAction: action?.onClick },
      ]);
      setTimeout(
        () => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        },
        action ? 8000 : 3600
      );
    },
    []
  );

  // Subscribe to Electron window & auto-updater IPC events
  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    void api.window.getAlwaysOnTop().then(setAlwaysOnTop).catch(() => {});
    void api.updater
      .getAppVersion()
      .then((ver) => setUpdaterStatus((prev) => ({ ...prev, currentVersion: ver || prev.currentVersion })))
      .catch(() => {});
    void api.updater
      .getReleasesUrl()
      .then((url) => setUpdaterStatus((prev) => ({ ...prev, releasesUrl: url })))
      .catch(() => {});

    // Signal healthy React mount immediately to disarm the 8-second Auto-Rollback Guard
    if (typeof api.updater.confirmBootHealthy === 'function') {
      void api.updater
        .confirmBootHealthy()
        .then((res) => {
          if (res?.ok) {
            setUpdaterStatus((prev) => ({
              ...prev,
              currentWebVersion: res.webVersion,
              currentCommitCount: res.commitCount,
              currentCommitSha: res.commitSha,
              features: res.features?.length ? res.features : prev.features,
              source: res.source,
            }));
            if (res.justUpdatedInfo) {
              setJustUpdatedInfo(res.justUpdatedInfo);
            }
          }
        })
        .catch(() => {});
    }

    if (typeof api.updater.getOtaInfo === 'function') {
      void api.updater
        .getOtaInfo()
        .then((info) => {
          setUpdaterStatus((prev) => ({
            ...prev,
            currentVersion: info.appVersion || prev.currentVersion,
            currentWebVersion: info.webVersion,
            currentCommitCount: info.commitCount,
            currentCommitSha: info.commitSha,
            features: info.features?.length ? info.features : prev.features,
            source: info.source,
            repoSlug: info.repoSlug,
          }));
        })
        .catch(() => {});
    }

    const unsubPin = api.window.onAlwaysOnTopChanged((val) => {
      setAlwaysOnTop(val);
    });
    const unsubUpdater = api.updater.onStatus((payload) => {
      setUpdaterStatus((prev) => ({ ...prev, ...payload }));
      if (payload.state === 'ota-ready-auto-apply') {
        setJustUpdatedInfo(null);
        setDismissedUpdateToast(false);
        if (payload.autoApplySeconds && payload.autoApplySeconds > 0) {
          setAutoApplyDeferred(false);
          setAutoApplyCountdown(payload.autoApplySeconds);
        } else {
          setAutoApplyCountdown(null);
        }
      } else if (
        payload.state === 'available' ||
        payload.state === 'downloaded' ||
        payload.state === 'ota-available'
      ) {
        setJustUpdatedInfo(null);
        setDismissedUpdateToast(false);
        setAutoApplyCountdown(null);
      }
      if (payload.state === 'rolled-back' && payload.message) {
        setAutoApplyCountdown(null);
        notify(payload.message, 'info');
      }
    });

    return () => {
      unsubPin();
      unsubUpdater();
    };
  }, [notify]);

  // Handle Drive token invalidation (401/403)
  useEffect(() => {
    driveService.setDriveTokenInvalidHandler(() => {
      clearAccessToken();
      setHasDriveToken(false);
      notify('Phiên kết nối Google Drive đã hết hạn. Vui lòng kết nối lại khi cần tải tệp.', 'info');
    });
    return () => driveService.setDriveTokenInvalidHandler(null);
  }, [notify]);

  // Subscribe to Firebase Auth state & silently restore Electron encrypted OAuth session
  useEffect(() => {
    const unsubscribe = subscribeToAuth((fbUser, tokenActive) => {
      if (fbUser) {
        setUser(fbUser);
        setIsAuthenticated(true);
        setFirebaseSynced(true);
        const scopes = getGrantedScopes();
        setGrantedScopes(scopes);
        setHasDriveToken(tokenActive && scopes.includes(DRIVE_FILE_SCOPE));
      } else {
        // NEVER wipe an active standalone Electron Google session when Firebase reports null
        if (desktopSessionActiveRef.current) {
          return;
        }
        setUser(GUEST_USER);
        setIsAuthenticated(false);
        setHasDriveToken(false);
        setGrantedScopes([]);
      }
    });

    if (window.electronAPI?.auth) {
      void restoreDesktopAuthSilently()
        .then((restored) => {
          if (restored.isSignedIn && restored.user) {
            desktopSessionActiveRef.current = true;
            setUser(restored.user);
            setIsAuthenticated(true);
            setFirebaseSynced(restored.firebaseSynced);
            setGrantedScopes(restored.grantedScopes);
            setHasDriveToken(restored.hasDriveAccess);
          }
        })
        .catch(() => {});
    }

    return unsubscribe;
  }, []);

  // Load tasks & official documents whenever active user changes
  useEffect(() => {
    let active = true;
    const uid = user.id || 'guest';
    (async () => {
      const [loadedTasks, loadedDocs] = await Promise.all([
        loadTasks(uid),
        loadOfficialDocuments(uid),
      ]);
      if (active) {
        setTasks(loadedTasks);
        setDocuments(loadedDocs);
      }
    })();
    return () => {
      active = false;
    };
  }, [user.id]);

  const handleAuthError = useCallback(
    (err: unknown) => {
      const dual = err as Partial<DualAuthError>;
      if (dual?.cancelled) {
        notify(dual.message || 'Bạn đã hủy đăng nhập Google.', 'info');
        return;
      }

      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';

      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        notify('Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.', 'info');
        return;
      }

      if (code === 'auth/popup-blocked') {
        notify(
          'Trình duyệt đã chặn cửa sổ bật lên đăng nhập Google. Vui lòng cho phép pop-up rồi thử lại.',
          'error'
        );
        return;
      }

      if (code === 'auth/unauthorized-domain') {
        notify(
          'Tên miền hiện tại chưa được cấp phép trong Firebase Authentication (Authorized domains).',
          'error'
        );
        return;
      }

      if (code === 'auth/network-request-failed') {
        notify('Không thể kết nối máy chủ Google. Vui lòng kiểm tra kết nối mạng.', 'error');
        return;
      }

      if (dual?.code === 'NOT_CONFIGURED') {
        notify(
          dual.message ||
            'Chưa cấu hình Google OAuth Desktop Client. Hãy chọn tệp JSON hoặc nhập Client ID trực tiếp.',
          'error',
          {
            label: 'Cấu hình Google ngay',
            onClick: () => setShowOAuthSettings(true),
          }
        );
        return;
      }

      if (dual?.message) {
        notify(dual.message, 'error');
        return;
      }

      console.error('Lỗi đăng nhập Google:', err);
      notify('Không thể đăng nhập Google lúc này. Vui lòng thử lại sau.', 'error');
    },
    [notify]
  );

  const handleGoogleSignIn = useCallback(async (): Promise<string | null> => {
    if (isSigningIn) return null;
    setIsSigningIn(true);
    if (isElectron) setShowAuthWaiting(true);
    try {
      const result = await signInWithGoogleDualMode();
      if (isElectron) {
        desktopSessionActiveRef.current = true;
      }
      setUser(result.user);
      setIsAuthenticated(true);
      setFirebaseSynced(result.firebaseSynced);
      setGrantedScopes(result.grantedScopes);
      setHasDriveToken(Boolean(result.accessToken && result.grantedScopes.includes(DRIVE_FILE_SCOPE)));
      void logUserActivity(result.user, 'Đăng nhập Google', 'auth', result.user.email);
      notify(
        result.firebaseSynced || !isElectron
          ? `Đã đăng nhập thành công: ${result.user.name}`
          : `Đã đăng nhập Google: ${result.user.name} (Lưu cục bộ & đồng bộ Drive)`,
        'success'
      );
      return result.accessToken;
    } catch (err) {
      handleAuthError(err);
      return null;
    } finally {
      setShowAuthWaiting(false);
      setIsSigningIn(false);
    }
  }, [handleAuthError, isElectron, isSigningIn, notify]);

  const handleRequestScope = useCallback(
    async (scope: string): Promise<string | null> => {
      if (isSigningIn) return null;
      setIsSigningIn(true);
      if (isElectron) setShowAuthWaiting(true);
      try {
        const result = await requestAdditionalGoogleScopes([scope]);
        if (isElectron) {
          desktopSessionActiveRef.current = true;
        }
        setUser(result.user);
        setIsAuthenticated(true);
        setFirebaseSynced(result.firebaseSynced);
        setGrantedScopes(result.grantedScopes);
        if (result.grantedScopes.includes(DRIVE_FILE_SCOPE) && result.accessToken) {
          setHasDriveToken(true);
        }
        const label =
          scope === DRIVE_FILE_SCOPE
            ? 'Google Drive (drive.file)'
            : scope === CALENDAR_EVENTS_SCOPE
            ? 'Google Lịch (calendar.events)'
            : scope;
        notify(`Đã kết nối thành công ${label}!`, 'success');
        return result.accessToken;
      } catch (err) {
        handleAuthError(err);
        return null;
      } finally {
        setShowAuthWaiting(false);
        setIsSigningIn(false);
      }
    },
    [handleAuthError, isElectron, isSigningIn, notify]
  );

  const handleRequestDriveAccess = useCallback(
    async (interactive: boolean, requiredScope: string = DRIVE_FILE_SCOPE): Promise<string | null> => {
      try {
        // Always attempt silent token refresh first without flashing the browser waiting modal
        const silent = await getValidGoogleAccessToken(requiredScope, false);
        if (silent.grantedScopes.length > 0) {
          setGrantedScopes(silent.grantedScopes);
        }
        if (silent.accessToken) {
          if (requiredScope === DRIVE_FILE_SCOPE) {
            setHasDriveToken(true);
          }
          return silent.accessToken;
        }
        if (!interactive) return null;

        if (isElectron) setShowAuthWaiting(true);
        const granted = await getValidGoogleAccessToken(requiredScope, true);
        if (granted.grantedScopes.length > 0) {
          setGrantedScopes(granted.grantedScopes);
        }
        if (requiredScope === DRIVE_FILE_SCOPE && granted.accessToken) {
          setHasDriveToken(true);
        }
        return granted.accessToken;
      } catch (err) {
        handleAuthError(err);
        return null;
      } finally {
        if (isElectron) setShowAuthWaiting(false);
      }
    },
    [handleAuthError, isElectron]
  );

  const handleCancelPendingAuth = useCallback(async () => {
    setShowAuthWaiting(false);
    setIsSigningIn(false);
    await cancelPendingDesktopAuth();
    notify('Đã hủy phiên đăng nhập Google.', 'info');
  }, [notify]);

  const handleReopenPendingAuth = useCallback(async () => {
    const ok = await reopenPendingDesktopAuth();
    if (!ok) {
      notify('Không tìm thấy phiên đăng nhập đang chờ.', 'info');
    }
  }, [notify]);

  const handleSignOut = async () => {
    try {
      void logUserActivity(user, 'Đăng xuất & thu hồi token', 'auth');
      desktopSessionActiveRef.current = false;
      await signOutGoogleDualMode();
      setUser(GUEST_USER);
      setIsAuthenticated(false);
      setFirebaseSynced(true);
      setHasDriveToken(false);
      setGrantedScopes([]);
      setShowPrivacyModal(false);
      notify('Đã ngắt kết nối và đăng xuất tài khoản Google an toàn.', 'info');
    } catch {
      notify('Không thể đăng xuất lúc này.', 'error');
    }
  };

  const handleSaveTask = useCallback(
    async (task: Task, isNew: boolean): Promise<Task> => {
      // Optimistic update
      setTasks((prev) => {
        const next = isNew
          ? [task, ...prev.filter((t) => t.id !== task.id)]
          : prev.map((t) => (t.id === task.id ? task : t));
        return next;
      });
      const saved = await saveTask(user.id, task, isNew);
      void logUserActivity(
        user,
        isNew ? 'Tạo công việc mới' : 'Cập nhật công việc',
        'task',
        `${saved.title} (${saved.status})`
      );
      return saved;
    },
    [user]
  );

  const handleDeleteTasks = useCallback(
    async (taskIds: string[]): Promise<void> => {
      const idSet = new Set(taskIds);
      setTasks((prev) => prev.filter((t) => !idSet.has(t.id)));
      for (const id of taskIds) {
        await deleteTaskRecord(user.id, id);
      }
      void logUserActivity(
        user,
        'Xóa công việc',
        'task',
        `Đã xóa ${taskIds.length} công việc`
      );
    },
    [user]
  );

  const handleSaveDocument = useCallback(
    async (docItem: OfficialDocument): Promise<OfficialDocument> => {
      setDocuments((prev) => [docItem, ...prev.filter((d) => d.id !== docItem.id)]);
      const saved = await saveOfficialDocument(user.id, docItem);
      void logUserActivity(
        user,
        'Thêm văn bản mới',
        'official_document',
        `${saved.documentType.toUpperCase()} · ${saved.docNumber}`
      );
      return saved;
    },
    [user]
  );

  const handleDeleteDocument = useCallback(
    async (docId: string): Promise<void> => {
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      await deleteOfficialDocumentRecord(user.id, docId);
      void logUserActivity(user, 'Xóa văn bản', 'official_document', `ID: ${docId}`);
    },
    [user]
  );

  const navigateTo = (mod: AppModule) => {
    setActiveModule(mod);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleAlwaysOnTop = async () => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      const next = await api.window.toggleAlwaysOnTop();
      setAlwaysOnTop(next);
      notify(
        next
          ? 'Đã ghim MY WORK nổi trên tất cả cửa sổ Windows.'
          : 'Đã tắt chế độ ghim nổi cửa sổ.',
        'info'
      );
    } catch {
      notify('Không thể thay đổi chế độ ghim nổi.', 'error');
    }
  };

  const handleCheckUpdates = useCallback(async () => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      const res = await api.updater.checkForUpdates();
      setUpdaterStatus((prev) => ({ ...prev, ...res }));
    } catch {
      notify('Không thể kiểm tra cập nhật lúc này.', 'error');
    }
  }, [notify]);

  const handleDownloadUpdate = useCallback(async () => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      await api.updater.downloadUpdate();
    } catch {
      notify('Không thể tải bản cập nhật.', 'error');
    }
  }, [notify]);

  const handleApplyOtaNow = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.updater?.applyOtaNow || isApplyingOta) return;
    setAutoApplyCountdown(null);
    setAutoApplyDeferred(true);
    setIsApplyingOta(true);
    try {
      const res = await api.updater.applyOtaNow();
      if (!res.ok) {
        notify(res.error || 'Không thể áp dụng gói tính năng mới OTA.', 'error');
        setIsApplyingOta(false);
      }
    } catch {
      notify('Không thể áp dụng gói tính năng mới lúc này.', 'error');
      setIsApplyingOta(false);
    }
  }, [isApplyingOta, notify]);

  const handleDeferAutoApply = useCallback(() => {
    setAutoApplyDeferred(true);
    setAutoApplyCountdown(null);
    setDismissedUpdateToast(true);
  }, []);

  // Live 4s -> 0s countdown auto-apply for ready OTA bundles
  useEffect(() => {
    if (
      updaterStatus.state !== 'ota-ready-auto-apply' ||
      autoApplyCountdown === null ||
      autoApplyDeferred ||
      isApplyingOta
    ) {
      return;
    }
    if (autoApplyCountdown <= 0) {
      void handleApplyOtaNow();
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoApplyCountdown((prev) => (prev !== null ? Math.max(0, prev - 1) : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    updaterStatus.state,
    autoApplyCountdown,
    autoApplyDeferred,
    isApplyingOta,
    handleApplyOtaNow,
  ]);

  const handleInstallUpdate = useCallback(async () => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      await api.updater.quitAndInstall();
    } catch {
      notify('Không thể khởi động lại để cài đặt bản cập nhật.', 'error');
    }
  }, [notify]);

  const handleOpenUpdateModal = () => {
    setShowUpdateModal(true);
    setDismissedUpdateToast(true);
    if (isElectron && updaterStatus.state === 'idle') {
      void handleCheckUpdates();
    }
  };

  const hasPendingUpdate =
    updaterStatus.state === 'available' ||
    updaterStatus.state === 'downloaded' ||
    updaterStatus.state === 'ota-available' ||
    updaterStatus.state === 'ota-ready-auto-apply';

  const hasFeatureUpdate =
    updaterStatus.state === 'ota-available' || updaterStatus.state === 'ota-ready-auto-apply';

  const isRepoUnreachable = updaterStatus.state === 'repo-unreachable';

  return (
    <div
      className={`min-h-screen flex flex-col bg-[#F4F6F9] text-slate-900 ${
        isWindowsElectron ? 'windows-electron' : ''
      }`}
    >
      {/* Windows Electron Custom Red Titlebar (matches titleBarOverlay #C1272D, height 40px) */}
      {isWindowsElectron && (
        <div className="sticky top-0 z-40 h-10 bg-[#C1272D] text-white flex items-center justify-between px-3 pr-[142px] app-drag-region border-b border-[#A02025]">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="./logo.png"
              alt="Logo MY WORK"
              className="w-5 h-5 rounded object-contain bg-white p-[1px] shrink-0 shadow-sm"
            />
            <span className="text-xs font-bold tracking-wide truncate">MY WORK · Desktop</span>
            <span className="hidden sm:inline text-[10px] text-white/75 font-mono px-1.5 py-0.5 rounded bg-black/15 whitespace-nowrap">
              Ctrl+Shift+M
            </span>
          </div>

          <button
            type="button"
            onClick={handleToggleAlwaysOnTop}
            title={
              alwaysOnTop
                ? 'Đang ghim nổi trên màn hình — Nhấn để bỏ ghim'
                : 'Ghim MY WORK nổi trên tất cả các phần mềm khác'
            }
            className={`app-no-drag inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
              alwaysOnTop
                ? 'bg-white text-[#C1272D] shadow-sm'
                : 'bg-white/15 text-white hover:bg-white/25'
            }`}
          >
            {alwaysOnTop ? (
              <>
                <Pin className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">Đang ghim nổi</span>
              </>
            ) : (
              <>
                <PinOff className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Ghim nổi</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Sticky Top Navigation Header */}
      <header
        className={`sticky ${
          isWindowsElectron ? 'top-10' : 'top-0'
        } z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-3 ${
          isWindowsElectron ? 'app-drag-region' : ''
        }`}
      >
        {/* Brand */}
        <button
          type="button"
          onClick={() => navigateTo('calendar_vn')}
          className="app-no-drag flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left group"
        >
          <img
            src="./logo.png"
            alt="Logo MY WORK"
            className="w-9 h-9 rounded-xl object-contain bg-white p-0.5 shadow-sm border border-slate-200/80 group-hover:scale-[1.03] transition-transform"
          />
          <span className="text-lg font-extrabold tracking-tight text-slate-900">
            MY WORK
          </span>
        </button>

        {/* Wide Window (>= 960px): 4 Module Navigation Tabs inline in Header */}
        <nav aria-label="Điều hướng 4 phân hệ" className="app-no-drag hidden min-[960px]:flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.id;
            const needsSignInDot =
              !isAuthenticated && (item.id === 'tasks' || item.id === 'documents');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                title={
                  needsSignInDot
                    ? `${item.label} — Đăng nhập Google để tự động đồng bộ Drive & Lịch`
                    : item.label
                }
                className={`relative inline-flex items-center gap-1.5 xl:gap-2 px-2.5 xl:px-3.5 py-2 rounded-lg text-[13px] xl:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-[#C1272D] bg-red-50'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="xl:hidden">{item.shortLabel}</span>
                <span className="hidden xl:inline">{item.label}</span>
                {needsSignInDot && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                  />
                )}
                {isActive && (
                  <motion.span
                    layoutId="activeNavUnderline"
                    className="absolute bottom-0 left-3 right-3 h-0.5 bg-[#C1272D] rounded-full"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Account, Update & Drive Status */}
        <div className="app-no-drag flex items-center gap-2 shrink-0">
          {/* Update Button */}
          <button
            type="button"
            onClick={handleOpenUpdateModal}
            title={
              hasFeatureUpdate
                ? `Có tính năng mới ${updaterStatus.webVersion || ''}`
                : hasPendingUpdate
                ? `Có bản cập nhật mới v${updaterStatus.version || ''}`
                : isRepoUnreachable
                ? 'Chưa đọc được gói cập nhật từ GitHub (kho có thể đang Private)'
                : `Phiên bản ${updaterStatus.currentWebVersion || `v${updaterStatus.currentVersion}`} — Kiểm tra cập nhật`
            }
            className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              hasPendingUpdate
                ? 'bg-red-50 border-red-200 text-[#C1272D] hover:bg-red-100'
                : isRepoUnreachable
                ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {updaterStatus.state === 'checking' || updaterStatus.state === 'ota-downloading' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : hasPendingUpdate ? (
              <Download className="w-3.5 h-3.5" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span className="hidden xl:inline">
              {hasFeatureUpdate
                ? 'Có tính năng mới'
                : hasPendingUpdate
                ? 'Có bản mới'
                : 'Cập nhật'}
            </span>
            <span className="text-[11px] font-mono tabular-nums opacity-80">
              v{updaterStatus.currentVersion}
            </span>
            {hasPendingUpdate && (
              <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#C1272D] opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#C1272D]" />
              </span>
            )}
            {!hasPendingUpdate && isRepoUnreachable && (
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 inline-flex rounded-full h-2.5 w-2.5 bg-amber-500 ring-2 ring-white"
              />
            )}
          </button>

          {/* Google OAuth Settings Button */}
          <button
            type="button"
            onClick={() => setShowOAuthSettings(true)}
            title="Cài đặt kết nối Google (OAuth Desktop / tệp JSON)"
            aria-label="Cài đặt kết nối Google"
            className="p-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-[#C1272D] transition-colors shrink-0"
          >
            <Settings className="w-4 h-4" />
          </button>

          {isAuthenticated ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowPrivacyModal(true)}
                title="Đã đăng nhập Google — Xem quyền riêng tư & kết nối"
                className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-slate-100 transition-colors text-left"
              >
                <div className="relative shrink-0">
                  {user.picture ? (
                    <img
                      src={user.picture}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-full border border-slate-200 object-cover"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-slate-800 text-white flex items-center justify-center text-xs font-bold">
                      {(user.name || 'U').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white"
                  />
                </div>
                <div className="hidden md:block text-left max-w-[140px]">
                  <p className="text-xs font-bold text-slate-900 truncate leading-tight">
                    {user.name}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate leading-tight">
                    {user.email}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={handleSignOut}
                title="Ngắt kết nối & Đăng xuất an toàn"
                className="p-2 rounded-lg text-slate-500 hover:text-[#C1272D] hover:bg-red-50 transition-colors shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void handleGoogleSignIn()}
              title="Đăng nhập 1 lần để tự động đồng bộ Google Drive, Google Lịch và dữ liệu đám mây"
              className="relative gsi-material-button text-xs sm:text-sm py-1.5 px-3"
            >
              <GoogleLogoSvg />
              <span className="hidden sm:inline">Đăng nhập bằng Google</span>
              <span className="sm:hidden">Đăng nhập</span>
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-white animate-pulse ml-0.5 shrink-0"
              />
            </button>
          )}

        </div>
      </header>

      {/* Compact Always-Visible 4 Module Tab Bar for Pop-up / Narrow Windows (< 960px) */}
      <nav
        aria-label="Thanh chuyển 4 phân hệ"
        className={`app-no-drag min-[960px]:hidden sticky ${
          isWindowsElectron ? 'top-[104px]' : 'top-16'
        } z-20 bg-white border-b border-slate-200 px-2 py-1.5 shadow-xs overflow-x-auto`}
      >
        <div className="grid grid-cols-4 gap-1 min-w-[340px]">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.id;
            const needsSignInDot =
              !isAuthenticated && (item.id === 'tasks' || item.id === 'documents');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                title={
                  needsSignInDot
                    ? `${item.label} — Đăng nhập Google để tự động đồng bộ Drive & Lịch`
                    : item.label
                }
                className={`relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-2 py-1.5 sm:py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#C1272D] text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="truncate">{item.shortLabel}</span>
                {needsSignInDot && (
                  <span
                    aria-hidden="true"
                    className={`absolute top-1 right-1.5 w-1.5 h-1.5 rounded-full ${
                      isActive ? 'bg-amber-200' : 'bg-amber-400'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeModule}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
          >
            {activeModule === 'calendar_vn' && (
              <VietnameseCalendar
                tasks={tasks}
                documents={documents}
                onNavigate={navigateTo}
              />
            )}
            {activeModule === 'calendar_khmer' && <KhmerCalendar />}
            {activeModule === 'tasks' && (
              <TaskManagement
                user={user}
                tasks={tasks}
                isAuthenticated={isAuthenticated}
                hasDriveToken={hasDriveToken}
                onRequestDriveAccess={handleRequestDriveAccess}
                onSaveTask={handleSaveTask}
                onDeleteTasks={handleDeleteTasks}
                onBackHome={() => navigateTo('calendar_vn')}
                onNotify={notify}
              />
            )}
            {activeModule === 'documents' && (
              <OfficialDocumentManagement
                user={user}
                documents={documents}
                isAuthenticated={isAuthenticated}
                hasDriveToken={hasDriveToken}
                onSignIn={() => void handleGoogleSignIn()}
                onRequestDriveAccess={handleRequestDriveAccess}
                onSaveDocument={handleSaveDocument}
                onDeleteDocument={handleDeleteDocument}
                onBackHome={() => navigateTo('calendar_vn')}
                onNotify={notify}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            <strong className="text-slate-700">MY WORK</strong> — Hành chính &amp; Lịch Vạn Niên (Việt Nam · Khmer)
          </span>
          <span>
            {isAuthenticated
              ? 'Đồng bộ đám mây Firebase Firestore & Google Workspace'
              : 'Đang lưu cục bộ trên trình duyệt · Đăng nhập Google để đồng bộ đám mây'}
          </span>
        </div>
      </footer>

      {/* Toast Notification Stack (bottom-left) */}
      <div className="fixed bottom-5 left-5 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        <AnimatePresence>
          {toasts.map((toast) => {
            const Icon =
              toast.type === 'success'
                ? CheckCircle2
                : toast.type === 'error'
                ? AlertCircle
                : Info;
            const styleClass =
              toast.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : toast.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-slate-900 border-slate-800 text-white';
            return (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, x: -16, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: -16, scale: 0.96 }}
                className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-xs font-medium leading-snug ${styleClass}`}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-2 min-w-0">
                  <span>{toast.message}</span>
                  {toast.actionLabel && toast.onAction && (
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setToasts((prev) => prev.filter((t) => t.id !== toast.id));
                          toast.onAction?.();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-[11px] font-bold transition-colors"
                      >
                        <Settings className="w-3.5 h-3.5" />
                        {toast.actionLabel}
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      {/* Floating Update Available / Post-Update Toast (bottom-right) */}
      <AnimatePresence>
        {isElectron &&
          !showUpdateModal &&
          ((Boolean(justUpdatedInfo) && !hasPendingUpdate) ||
            (hasPendingUpdate && !dismissedUpdateToast)) && (
            <UpdateToast
              status={updaterStatus}
              isApplying={isApplyingOta}
              autoApplyCountdown={autoApplyDeferred ? null : autoApplyCountdown}
              justUpdatedInfo={hasPendingUpdate ? null : justUpdatedInfo}
              onDismiss={() => setDismissedUpdateToast(true)}
              onDeferAutoApply={handleDeferAutoApply}
              onApplyOta={() => void handleApplyOtaNow()}
              onOpenModal={handleOpenUpdateModal}
              onInstallExe={() => void handleInstallUpdate()}
              onDismissJustUpdated={() => setJustUpdatedInfo(null)}
            />
          )}
      </AnimatePresence>

      {/* Auto-Update Modal */}
      <AnimatePresence>
        {showUpdateModal && (
          <UpdateModal
            status={updaterStatus}
            isElectron={isElectron}
            isApplyingOta={isApplyingOta}
            autoApplyCountdown={autoApplyDeferred ? null : autoApplyCountdown}
            justUpdatedInfo={justUpdatedInfo}
            onClose={() => setShowUpdateModal(false)}
            onCheck={handleCheckUpdates}
            onDownload={handleDownloadUpdate}
            onApplyOta={() => void handleApplyOtaNow()}
            onDeferAutoApply={handleDeferAutoApply}
            onInstall={handleInstallUpdate}
          />
        )}
      </AnimatePresence>
      {/* Electron System Browser OAuth Waiting Modal */}
      <AnimatePresence>
        {showAuthWaiting && (
          <GoogleAuthWaitingModal
            onReopen={() => void handleReopenPendingAuth()}
            onCancel={() => void handleCancelPendingAuth()}
          />
        )}
      </AnimatePresence>

      {/* Google Privacy & Incremental Scope Modal */}
      <AnimatePresence>
        {showPrivacyModal && isAuthenticated && (
          <GooglePrivacyModal
            user={user}
            grantedScopes={grantedScopes}
            isElectron={isElectron}
            isBusy={isSigningIn}
            firebaseSynced={firebaseSynced}
            onClose={() => setShowPrivacyModal(false)}
            onRequestScope={(scope) => void handleRequestScope(scope)}
            onSignOut={() => void handleSignOut()}
          />
        )}
      </AnimatePresence>

      {/* Google OAuth Desktop Settings Modal (JSON Import / Manual / 3-tier status) */}
      <AnimatePresence>
        {showOAuthSettings && (
          <GoogleOAuthSettingsModal
            isElectron={isElectron}
            onClose={() => setShowOAuthSettings(false)}
            onSignInNow={() => {
              setShowOAuthSettings(false);
              void handleGoogleSignIn();
            }}
            onNotify={notify}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MyWorkApp />
    </ErrorBoundary>
  );
}

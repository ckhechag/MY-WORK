import React, { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Calendar,
  Moon,
  CheckSquare,
  FileText,
  LogOut,
  HardDrive,
  Menu,
  X,
  CheckCircle2,
  AlertCircle,
  Info,
} from 'lucide-react';
import { AppModule, OfficialDocument, Task, User } from './types';
import {
  clearAccessToken,
  deleteOfficialDocumentRecord,
  deleteTaskRecord,
  getAccessToken,
  loadOfficialDocuments,
  loadTasks,
  logUserActivity,
  saveOfficialDocument,
  saveTask,
  signInWithGoogle,
  signOutUser,
  subscribeToAuth,
} from './services/firebaseService';
import { driveService } from './services/driveService';
import { VietnameseCalendar } from './components/VietnameseCalendar';
import { KhmerCalendar } from './components/KhmerCalendar';
import { TaskManagement } from './components/TaskManagement';
import { OfficialDocumentManagement } from './components/OfficialDocumentManagement';
import { ErrorBoundary } from './components/ErrorBoundary';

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
}

const NAV_ITEMS: Array<{
  id: AppModule;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'calendar_vn', label: 'Lịch Việt', icon: Calendar },
  { id: 'calendar_khmer', label: 'Lịch Khmer', icon: Moon },
  { id: 'tasks', label: 'Quản lý công việc', icon: CheckSquare },
  { id: 'documents', label: 'Quản lý văn bản', icon: FileText },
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [user, setUser] = useState<User>(GUEST_USER);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [documents, setDocuments] = useState<OfficialDocument[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  // Handle Drive token invalidation (401/403)
  useEffect(() => {
    driveService.setDriveTokenInvalidHandler(() => {
      clearAccessToken();
      setHasDriveToken(false);
      notify('Phiên kết nối Google Drive đã hết hạn. Vui lòng kết nối lại khi cần tải tệp.', 'info');
    });
    return () => driveService.setDriveTokenInvalidHandler(null);
  }, [notify]);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsubscribe = subscribeToAuth((fbUser, tokenActive) => {
      if (fbUser) {
        setUser(fbUser);
        setIsAuthenticated(true);
        setHasDriveToken(tokenActive);
      } else {
        setUser(GUEST_USER);
        setIsAuthenticated(false);
        setHasDriveToken(false);
      }
    });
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

  const handleGoogleSignIn = async (forceConsent = false): Promise<string | null> => {
    setIsSigningIn(true);
    try {
      const result = await signInWithGoogle(forceConsent);
      setUser(result.user);
      setIsAuthenticated(true);
      setHasDriveToken(Boolean(result.accessToken));
      void logUserActivity(result.user, 'Đăng nhập Google', 'auth', result.user.email);
      notify(`Đã đăng nhập thành công: ${result.user.name}`, 'success');
      return result.accessToken;
    } catch (err) {
      console.error('Lỗi đăng nhập Google:', err);
      notify('Đăng nhập Google đã bị hủy hoặc bị chặn cửa sổ bật lên.', 'error');
      return null;
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleRequestDriveAccess = useCallback(
    async (interactive: boolean): Promise<string | null> => {
      const existing = getAccessToken();
      if (existing) return existing;
      if (!interactive) return null;
      return await handleGoogleSignIn(true);
    },
    []
  );

  const handleSignOut = async () => {
    try {
      void logUserActivity(user, 'Đăng xuất', 'auth');
      await signOutUser();
      setUser(GUEST_USER);
      setIsAuthenticated(false);
      setHasDriveToken(false);
      notify('Đã đăng xuất tài khoản Google.', 'info');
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
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] text-slate-900">
      {/* Sticky Top Navigation Header */}
      <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
        {/* Brand */}
        <button
          type="button"
          onClick={() => navigateTo('calendar_vn')}
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left group"
        >
          <span className="w-9 h-9 rounded-xl bg-[#C1272D] text-white flex items-center justify-center font-extrabold text-sm tracking-tight shadow-sm group-hover:bg-[#A02025] transition-colors">
            MW
          </span>
          <span className="text-lg font-extrabold tracking-tight text-slate-900">
            MY WORK
          </span>
        </button>

        {/* Desktop 4 Module Navigation Tabs */}
        <nav aria-label="Điều hướng 4 phân hệ" className="hidden lg:flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`relative inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-[#C1272D] bg-red-50'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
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

        {/* Right Account & Drive Status */}
        <div className="flex items-center gap-2.5 shrink-0">
          {isAuthenticated ? (
            <div className="flex items-center gap-2.5">
              <div
                className={`hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                  hasDriveToken
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
                title={
                  hasDriveToken
                    ? 'Đã kết nối Google Drive & Google Lịch'
                    : 'Nhấn kết nối Drive trong phân hệ Công việc/Văn bản để tải tệp'
                }
              >
                <HardDrive className="w-3.5 h-3.5" />
                <span className="whitespace-nowrap">{hasDriveToken ? 'Drive đã kết nối' : 'Drive chưa cấp quyền'}</span>
              </div>

              <div className="flex items-center gap-2">
                {user.picture ? (
                  <img
                    src={user.picture}
                    alt={user.name}
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded-full border border-slate-200 object-cover shrink-0"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-slate-800 text-white flex items-center justify-center text-xs font-bold shrink-0">
                    {(user.name || 'U').slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="hidden md:block text-left max-w-[140px]">
                  <p className="text-xs font-bold text-slate-900 truncate leading-tight">
                    {user.name}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate leading-tight">
                    {user.email}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                title="Đăng xuất"
                className="p-2 rounded-lg text-slate-500 hover:text-[#C1272D] hover:bg-red-50 transition-colors shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => handleGoogleSignIn(false)}
              className="gsi-material-button text-xs sm:text-sm py-1.5 px-3"
            >
              <GoogleLogoSvg />
              <span className="hidden sm:inline">Đăng nhập Google</span>
              <span className="sm:hidden">Đăng nhập</span>
            </button>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Mở menu điều hướng"
            className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Dropdown Nav */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.nav
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
            className="lg:hidden sticky top-16 z-20 bg-white border-b border-slate-200 px-4 py-3 shadow-sm grid grid-cols-2 gap-2"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                    isActive
                      ? 'bg-[#C1272D] text-white'
                      : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </motion.nav>
        )}
      </AnimatePresence>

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
                hasDriveToken={hasDriveToken}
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
                <span>{toast.message}</span>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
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

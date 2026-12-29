import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  X,
  RefreshCw,
  Download,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Loader2,
  Laptop,
  Keyboard,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { UpdaterStatusPayload } from '../electron';

interface UpdateModalProps {
  status: UpdaterStatusPayload;
  isElectron: boolean;
  isApplyingOta: boolean;
  onClose: () => void;
  onCheck: () => void;
  onDownload: () => void;
  onApplyOta: () => void;
  onInstall: () => void;
}

interface WebManifestPreview {
  appVersion: string;
  webVersion: string;
  buildNumber: number;
  changelog: string;
  releasedAt: string;
  sha256?: string;
}

function formatBytesMB(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  status,
  isElectron,
  isApplyingOta,
  onClose,
  onCheck,
  onDownload,
  onApplyOta,
  onInstall,
}) => {
  const isDesktop =
    isElectron || Boolean(window.electronAPI?.isElectron || window.electronAPI?.updater);

  const [autoDownload, setAutoDownload] = useState(true);
  const [shortcutEnabled, setShortcutEnabled] = useState(true);
  const [webManifest, setWebManifest] = useState<WebManifestPreview | null>(null);
  const [webChecking, setWebChecking] = useState(false);

  useEffect(() => {
    if (!isDesktop || !window.electronAPI) return;
    void window.electronAPI.updater.getAutoDownload().then(setAutoDownload).catch(() => {});
    void window.electronAPI.window.getShortcutEnabled().then(setShortcutEnabled).catch(() => {});
  }, [isDesktop]);

  // Web fallback: check public ota-manifest.json if repo slug is configured
  useEffect(() => {
    if (isDesktop) return;
    const repoSlug = (status.repoSlug || 'giaitri849/MY-WORK').trim();
    if (!repoSlug || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoSlug)) return;

    let cancelled = false;
    setWebChecking(true);
    fetch(`https://github.com/${repoSlug}/releases/download/ota-latest/ota-manifest.json?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.webVersion === 'string') {
          setWebManifest({
            appVersion: String(data.appVersion || '1.0.0'),
            webVersion: String(data.webVersion),
            buildNumber: Number(data.buildNumber || 0),
            changelog: typeof data.changelog === 'string' ? data.changelog : '',
            releasedAt: typeof data.releasedAt === 'string' ? data.releasedAt : '',
            sha256: typeof data.sha256 === 'string' ? data.sha256 : undefined,
          });
        }
      })
      .catch(() => {
        // GitHub CORS or offline in browser — silently ignore
      })
      .finally(() => {
        if (!cancelled) setWebChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isDesktop, status.repoSlug]);

  const handleToggleAutoDownload = async (checked: boolean) => {
    setAutoDownload(checked);
    try {
      const next = await window.electronAPI?.updater.setAutoDownload(checked);
      if (typeof next === 'boolean') setAutoDownload(next);
    } catch {
      // ignore
    }
  };

  const handleToggleShortcut = async (checked: boolean) => {
    setShortcutEnabled(checked);
    try {
      const next = await window.electronAPI?.window.toggleShortcut(checked);
      if (typeof next === 'boolean') setShortcutEnabled(next);
    } catch {
      // ignore
    }
  };

  const releasesUrl = status.releasesUrl || 'https://github.com';
  const percent = Math.min(100, Math.max(0, Math.round(status.percent || 0)));
  const isOtaDownloading = status.state === 'ota-downloading';
  const isExeDownloading = status.state === 'downloading';
  const isDownloadingAny = isOtaDownloading || isExeDownloading;
  const isOtaReady = status.state === 'ota-ready';
  const isOtaAvailable = status.state === 'ota-available';
  const isExeAvailable = status.state === 'available';
  const isExeDownloaded = status.state === 'downloaded';

  const currentOtaLabel =
    status.currentWebVersion ||
    (status.currentBuildNumber
      ? `${status.currentVersion} (Bản cập nhật #${status.currentBuildNumber})`
      : `${status.currentVersion || '1.0.0'} (Gốc)`);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ scale: 0.96, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.96, opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Laptop className="w-5 h-5 text-red-400" />
            <div>
              <h2 className="text-base font-bold leading-tight">Cập nhật phần mềm MY WORK</h2>
              <p className="text-[11px] text-slate-300 mt-0.5 tabular-nums">
                {isDesktop
                  ? `Bản Desktop .exe v${status.currentVersion || '1.0.0'} · ${status.source === 'ota' ? 'Tính năng OTA nóng' : 'Bản gốc'}`
                  : `Phiên bản đang xem: v${status.currentVersion || '1.0.0'}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ cập nhật"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-sm">
          {/* Web Mode Notice */}
          {!isDesktop ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-start gap-2.5">
                <Laptop className="w-5 h-5 text-[#C1272D] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900">
                    Bạn đang mở MY WORK trên trình duyệt web
                  </p>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Cơ chế tự động cập nhật nóng (OTA) và cập nhật lõi im lặng hoạt động trực tiếp trên phần mềm Windows (<strong>.exe</strong>). Cài đặt bản Desktop để dùng Pop-up, Ghim nổi, phím tắt <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-mono">Ctrl+Shift+M</kbd> và tự cập nhật tính năng trong 2 giây.
                  </p>
                </div>
              </div>

              {webChecking && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Đang kiểm tra thông tin bản phát hành mới nhất từ GitHub...
                </div>
              )}

              {webManifest && (
                <div className="p-3 rounded-xl bg-white border border-emerald-200 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-emerald-800 inline-flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      Mới nhất trên GitHub: {webManifest.webVersion}
                    </span>
                    {webManifest.releasedAt && (
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {new Date(webManifest.releasedAt).toLocaleDateString('vi-VN')}
                      </span>
                    )}
                  </div>
                  {webManifest.changelog && (
                    <p className="text-slate-600 whitespace-pre-wrap leading-relaxed line-clamp-3">
                      {webManifest.changelog}
                    </p>
                  )}
                </div>
              )}

              <a
                href={releasesUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-sm font-semibold transition-colors"
              >
                <Download className="w-4 h-4" />
                Tải bản cài đặt Windows (.exe) mới nhất từ GitHub
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          ) : (
            <>
              {/* Dual Version Cards: Core EXE + OTA Feature Bundle */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500 font-medium">Phiên bản phần mềm (.exe)</p>
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    v{status.currentVersion}
                  </p>
                </div>
                <div
                  className={`p-3 rounded-xl border ${
                    isOtaReady || isOtaAvailable || isExeAvailable || isExeDownloaded
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <p className="text-[11px] text-slate-500 font-medium">
                    Phiên bản tính năng (OTA)
                  </p>
                  <p className="text-sm font-bold text-slate-900 tabular-nums mt-1 leading-snug">
                    {currentOtaLabel}
                  </p>
                </div>
              </div>

              {/* Status Banner */}
              {status.state === 'checking' && (
                <div className="flex items-center gap-3 p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs font-medium">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-700" />
                  <span>{status.message || 'Đang kiểm tra tính năng mới từ GitHub...'}</span>
                </div>
              )}

              {status.state === 'not-available' && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  <div className="space-y-1.5">
                    <p>
                      {status.message ||
                        `MY WORK đang ở bản tính năng mới nhất (${currentOtaLabel}).`}
                    </p>
                    <a
                      href={releasesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline"
                    >
                      Mở trang GitHub Releases
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}

              {status.state === 'rolled-back' && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium leading-relaxed">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <p>{status.message}</p>
                </div>
              )}

              {isOtaAvailable && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
                  <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <div>
                    <p className="font-bold">
                      Có tính năng mới {status.webVersion || `v${status.version}`}!
                    </p>
                    <p className="text-[11px] opacity-85 mt-0.5">
                      Cập nhật nóng OTA ({formatBytesMB(status.sizeBytes)}) — không cần cài lại .exe.
                    </p>
                  </div>
                </div>
              )}

              {isExeAvailable && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
                  <Download className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <div>
                    <p className="font-bold">Phát hiện phiên bản lõi mới v{status.version}!</p>
                    {status.releaseDate && (
                      <p className="text-[11px] opacity-80 mt-0.5">
                        Ngày phát hành: {new Date(status.releaseDate).toLocaleDateString('vi-VN')}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {isDownloadingAny && (
                <div className="space-y-2 p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                  <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                    <span>
                      {isOtaDownloading
                        ? `Đang tải ngầm tính năng mới ${status.webVersion || ''}...`
                        : `Đang tải bản cập nhật lõi v${status.version}...`}
                    </span>
                    <span className="tabular-nums">{percent}%</span>
                  </div>
                  <div className="h-2.5 bg-blue-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#C1272D] rounded-full transition-all duration-200"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-blue-800 tabular-nums">
                    <span>
                      {formatBytesMB(status.transferred)} / {formatBytesMB(status.total)}
                    </span>
                    <span>{formatBytesMB(status.bytesPerSecond)}/s</span>
                  </div>
                </div>
              )}

              {isOtaReady && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  <span>
                    Đã tải &amp; xác thực xong tính năng mới{' '}
                    <strong>{status.webVersion || `v${status.version}`}</strong>. Nhấn{' '}
                    <strong>Áp dụng ngay</strong> để nạp trong ~2 giây (không cần cài lại .exe, giữ nguyên tài khoản Google và mọi dữ liệu).
                  </span>
                </div>
              )}

              {isExeDownloaded && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  <span>
                    Đã tải xong bản nâng cấp lõi <strong>v{status.version}</strong>. Nhấn{' '}
                    <strong>Cập nhật &amp; Khởi động lại tự động</strong> để cài đặt im lặng tại chỗ.
                  </span>
                </div>
              )}

              {status.state === 'error' && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-900 text-xs leading-relaxed">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#C1272D]" />
                  <div className="space-y-1.5">
                    <p>{status.message || 'Không thể kiểm tra cập nhật lúc này.'}</p>
                    <a
                      href={releasesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#C1272D] hover:underline"
                    >
                      Mở trang GitHub Releases
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}

              {/* SHA-256 Integrity Verification Badge */}
              {status.sha256 && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold text-slate-700 shrink-0">SHA-256:</span>
                  <span className="font-mono truncate" title={status.sha256}>
                    {status.sha256.slice(0, 16)}…{status.sha256.slice(-12)}
                  </span>
                </div>
              )}

              {/* Release Notes / Changelog */}
              {status.releaseNotes && (
                <div>
                  <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-1.5">
                    Nội dung nâng cấp (Changelog)
                  </h3>
                  <div className="max-h-40 overflow-y-auto p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed custom-scrollbar">
                    {status.releaseNotes}
                  </div>
                </div>
              )}

              {/* Desktop Preferences */}
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <label className="flex items-center justify-between gap-3 text-xs text-slate-700 cursor-pointer select-none">
                  <span className="font-medium">
                    Tự động tải ngầm tính năng mới từ GitHub
                  </span>
                  <input
                    type="checkbox"
                    checked={autoDownload}
                    onChange={(e) => handleToggleAutoDownload(e.target.checked)}
                    className="sr-only peer"
                  />
                  <span className="w-9 h-5 rounded-full bg-slate-200 peer-checked:bg-[#C1272D] relative transition-colors shrink-0 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform peer-checked:after:translate-x-4" />
                </label>

                <label className="flex items-center justify-between gap-3 text-xs text-slate-700 cursor-pointer select-none">
                  <span className="inline-flex items-center gap-1.5">
                    <Keyboard className="w-3.5 h-3.5 text-slate-500" />
                    Phím tắt bật pop-up nhanh (Ctrl + Shift + M)
                  </span>
                  <input
                    type="checkbox"
                    checked={shortcutEnabled}
                    onChange={(e) => handleToggleShortcut(e.target.checked)}
                    className="sr-only peer"
                  />
                  <span className="w-9 h-5 rounded-full bg-slate-200 peer-checked:bg-[#C1272D] relative transition-colors shrink-0 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:bg-white after:rounded-full after:transition-transform peer-checked:after:translate-x-4" />
                </label>
              </div>
            </>
          )}

          {/* Footer Action Buttons */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Đóng
            </button>

            {isDesktop && (isOtaAvailable || isExeAvailable) && (
              <button
                type="button"
                onClick={onDownload}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-xs sm:text-sm font-semibold"
              >
                <Download className="w-4 h-4" />
                {isOtaAvailable ? 'Tải tính năng mới' : 'Tải bản cập nhật'}
              </button>
            )}

            {isDesktop && isOtaReady && (
              <button
                type="button"
                disabled={isApplyingOta}
                onClick={onApplyOta}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold"
              >
                {isApplyingOta ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Zap className="w-4 h-4" />
                )}
                {isApplyingOta ? 'Đang áp dụng...' : 'Áp dụng ngay (Không cần cài lại)'}
              </button>
            )}

            {isDesktop && isExeDownloaded && (
              <button
                type="button"
                onClick={onInstall}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold"
              >
                <RotateCcw className="w-4 h-4" />
                Cập nhật &amp; Khởi động lại tự động
              </button>
            )}

            {isDesktop &&
              !isOtaAvailable &&
              !isExeAvailable &&
              !isDownloadingAny &&
              !isOtaReady &&
              !isExeDownloaded && (
                <button
                  type="button"
                  disabled={status.state === 'checking'}
                  onClick={onCheck}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold"
                >
                  <RefreshCw className={`w-4 h-4 ${status.state === 'checking' ? 'animate-spin' : ''}`} />
                  Kiểm tra cập nhật ngay
                </button>
              )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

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
} from 'lucide-react';
import { UpdaterStatusPayload } from '../electron';

interface UpdateModalProps {
  status: UpdaterStatusPayload;
  isElectron: boolean;
  onClose: () => void;
  onCheck: () => void;
  onDownload: () => void;
  onInstall: () => void;
}

function formatBytesMB(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  status,
  isElectron,
  onClose,
  onCheck,
  onDownload,
  onInstall,
}) => {
  const [autoDownload, setAutoDownload] = useState(false);
  const [shortcutEnabled, setShortcutEnabled] = useState(true);

  useEffect(() => {
    if (!isElectron || !window.electronAPI) return;
    void window.electronAPI.updater.getAutoDownload().then(setAutoDownload).catch(() => {});
    void window.electronAPI.window.getShortcutEnabled().then(setShortcutEnabled).catch(() => {});
  }, [isElectron]);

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
                Phiên bản đang dùng: v{status.currentVersion || '1.0.0'}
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
          {!isElectron ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-start gap-2.5">
                <Laptop className="w-5 h-5 text-[#C1272D] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900">
                    Bạn đang mở MY WORK trên trình duyệt web
                  </p>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Cơ chế tự động cập nhật trực tiếp qua <code className="font-mono">electron-updater</code> hoạt động trên bản phần mềm Windows (<strong>.exe</strong>). Bạn có thể tải bản cài đặt mới nhất từ GitHub Releases để sử dụng chế độ Pop-up, Ghim nổi, phím tắt <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-mono">Ctrl+Shift+M</kbd> và tự động cập nhật.
                  </p>
                </div>
              </div>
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
              {/* Version Comparison */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">Phiên bản hiện tại</p>
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    v{status.currentVersion}
                  </p>
                </div>
                <div
                  className={`p-3 rounded-xl border ${
                    status.state === 'available' || status.state === 'downloading' || status.state === 'downloaded'
                      ? 'bg-red-50 border-red-200'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <p className="text-[11px] text-slate-500">Mới nhất trên GitHub</p>
                  <p
                    className={`text-lg font-extrabold tabular-nums mt-0.5 ${
                      status.state === 'available' || status.state === 'downloading' || status.state === 'downloaded'
                        ? 'text-[#C1272D]'
                        : 'text-slate-900'
                    }`}
                  >
                    {status.version ? `v${status.version}` : '—'}
                  </p>
                </div>
              </div>

              {/* Status Banner */}
              {status.state === 'checking' && (
                <div className="flex items-center gap-3 p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs font-medium">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-700" />
                  <span>{status.message || 'Đang kiểm tra bản cập nhật từ GitHub...'}</span>
                </div>
              )}

              {status.state === 'not-available' && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  <div className="space-y-1.5">
                    <p>{status.message || 'Bạn đang sử dụng phiên bản mới nhất.'}</p>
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

              {status.state === 'available' && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
                  <Download className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <div>
                    <p className="font-bold">Phát hiện phiên bản mới v{status.version}!</p>
                    {status.releaseDate && (
                      <p className="text-[11px] opacity-80 mt-0.5">
                        Ngày phát hành: {new Date(status.releaseDate).toLocaleDateString('vi-VN')}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {status.state === 'downloading' && (
                <div className="space-y-2 p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                  <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                    <span>Đang tải bản cập nhật v{status.version}...</span>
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

              {status.state === 'downloaded' && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  <span>
                    Đã tải xong bản cập nhật <strong>v{status.version}</strong>. Nhấn{' '}
                    <strong>Khởi động lại &amp; Cài đặt ngay</strong> hoặc tắt ứng dụng để tự cài đặt.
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

              {/* Release Notes */}
              {status.releaseNotes && (
                <div>
                  <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-1.5">
                    Nội dung nâng cấp (Release Notes)
                  </h3>
                  <div className="max-h-40 overflow-y-auto p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed custom-scrollbar">
                    {status.releaseNotes}
                  </div>
                </div>
              )}

              {/* Desktop Preferences */}
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <label className="flex items-center justify-between gap-3 text-xs text-slate-700 cursor-pointer select-none">
                  <span>Tự động tải ngầm khi có bản cập nhật mới</span>
                  <input
                    type="checkbox"
                    checked={autoDownload}
                    onChange={(e) => handleToggleAutoDownload(e.target.checked)}
                    className="rounded border-slate-300 text-[#C1272D] focus:ring-[#C1272D]"
                  />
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
                    className="rounded border-slate-300 text-[#C1272D] focus:ring-[#C1272D]"
                  />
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

            {isElectron && status.state === 'available' && (
              <button
                type="button"
                onClick={onDownload}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-xs sm:text-sm font-semibold"
              >
                <Download className="w-4 h-4" />
                Tải bản cập nhật
              </button>
            )}

            {isElectron && status.state === 'downloaded' && (
              <button
                type="button"
                onClick={onInstall}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold"
              >
                <RotateCcw className="w-4 h-4" />
                Khởi động lại &amp; Cài đặt ngay
              </button>
            )}

            {isElectron &&
              status.state !== 'available' &&
              status.state !== 'downloading' &&
              status.state !== 'downloaded' && (
                <button
                  type="button"
                  disabled={status.state === 'checking'}
                  onClick={onCheck}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold"
                >
                  <RefreshCw className={`w-4 h-4 ${status.state === 'checking' ? 'animate-spin' : ''}`} />
                  Kiểm tra lại
                </button>
              )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

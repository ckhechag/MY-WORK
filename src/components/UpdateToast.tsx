import React from 'react';
import { motion } from 'motion/react';
import { Download, Sparkles, X, Zap, RotateCcw } from 'lucide-react';
import { UpdaterStatusPayload } from '../electron';

interface UpdateToastProps {
  status: UpdaterStatusPayload;
  isApplying: boolean;
  onDismiss: () => void;
  onApplyOta: () => void;
  onOpenModal: () => void;
  onInstallExe: () => void;
}

export const UpdateToast: React.FC<UpdateToastProps> = ({
  status,
  isApplying,
  onDismiss,
  onApplyOta,
  onOpenModal,
  onInstallExe,
}) => {
  const isOtaReady = status.state === 'ota-ready';
  const isExeDownloaded = status.state === 'downloaded';
  const isOtaAvailable = status.state === 'ota-available';

  const versionTag =
    status.buildNumber && status.version
      ? `v${status.version} #${status.buildNumber}`
      : status.webVersion || (status.version ? `v${status.version}` : '');

  const summary = (status.releaseNotes || '').trim().split(/\r?\n/).filter(Boolean).slice(0, 2).join(' · ');

  return (
    <motion.div
      initial={{ opacity: 0, y: 20, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 16, scale: 0.96 }}
      transition={{ duration: 0.18 }}
      className={`fixed bottom-5 right-5 z-50 w-[340px] max-w-[calc(100vw-2.5rem)] bg-white rounded-2xl shadow-xl p-4 border ${
        isOtaReady ? 'border-emerald-300 ring-1 ring-emerald-100' : 'border-red-200'
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <span
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              isOtaReady
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-red-50 text-[#C1272D]'
            }`}
          >
            {isOtaReady ? (
              <Sparkles className="w-4 h-4" />
            ) : isExeDownloaded ? (
              <RotateCcw className="w-4 h-4" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <p className="text-xs font-bold text-slate-900">
                {isOtaReady || isOtaAvailable
                  ? 'Đã có tính năng mới từ MY WORK!'
                  : isExeDownloaded
                  ? `Bản lõi v${status.version} đã sẵn sàng`
                  : `Đã có phiên bản mới v${status.version}`}
              </p>
              {versionTag && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono font-semibold text-slate-700 tabular-nums">
                  {versionTag}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 mt-1 leading-snug line-clamp-2">
              {summary ||
                (isOtaReady
                  ? 'Đã tải & kiểm tra SHA-256 thành công. Áp dụng ngay không cần cài lại .exe.'
                  : isExeDownloaded
                  ? 'Cập nhật im lặng tại chỗ và tự động mở lại ứng dụng.'
                  : 'Nhấn Xem & Cập nhật để xem chi tiết tính năng mới.')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Ẩn thông báo cập nhật"
          className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center justify-end gap-2 mt-3.5">
        <button
          type="button"
          disabled={isApplying}
          onClick={onDismiss}
          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
        >
          Để sau
        </button>

        {isOtaReady ? (
          <button
            type="button"
            disabled={isApplying}
            onClick={onApplyOta}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] disabled:opacity-60 text-white text-xs font-semibold shadow-sm"
          >
            <Zap className="w-3.5 h-3.5" />
            {isApplying ? 'Đang áp dụng...' : 'Áp dụng ngay (2 giây)'}
          </button>
        ) : isExeDownloaded ? (
          <button
            type="button"
            onClick={onInstallExe}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Cập nhật &amp; Mở lại
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-xs font-semibold shadow-sm"
          >
            Xem &amp; Cập nhật
          </button>
        )}
      </div>
    </motion.div>
  );
};

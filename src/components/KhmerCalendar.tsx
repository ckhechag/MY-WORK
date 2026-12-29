import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Flower2,
  Globe,
  LayoutGrid,
  Moon,
  Sparkles,
  Search,
  Info,
} from 'lucide-react';
import {
  convertSolarToKhmerLunar,
  formatKhmerShortDay,
  formatKhmerShortDayVi,
  getKhmerReferenceUrl,
  KHMER_WEEKDAYS_SHORT,
  toKhmerDigits,
} from '../utils/khmerLunar';
import { getVietnamDateParts } from '../utils/dateUtils';
import { getVietnameseWeekday } from '../utils/vietnameseLunar';

function toKey(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export const KhmerCalendar: React.FC = () => {
  const today = useMemo(() => getVietnamDateParts(), []);
  const todayKey = toKey(today.year, today.month, today.day);

  const [viewMonth, setViewMonth] = useState(today.month);
  const [viewYear, setViewYear] = useState(today.year);
  const [yearInput, setYearInput] = useState(String(today.year));
  const [viewMode, setViewMode] = useState<'grid' | 'reference'>('grid');
  const [selectedDate, setSelectedDate] = useState<{ day: number; month: number; year: number }>({
    day: today.day,
    month: today.month,
    year: today.year,
  });
  const [lookupDateInput, setLookupDateInput] = useState(
    `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`
  );

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth - 1, 1);
    const jsWeekday = firstDay.getDay();
    const startOffset = jsWeekday === 0 ? 6 : jsWeekday - 1;
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    const cells: Array<{
      day: number;
      month: number;
      year: number;
      inCurrentMonth: boolean;
      weekdayIdx: number;
      khmer: ReturnType<typeof convertSolarToKhmerLunar>;
      key: string;
    }> = [];

    for (let i = 0; i < totalCells; i++) {
      const d = new Date(viewYear, viewMonth - 1, 1 - startOffset + i);
      const y = d.getFullYear();
      const m = d.getMonth() + 1;
      const day = d.getDate();
      cells.push({
        day,
        month: m,
        year: y,
        inCurrentMonth: m === viewMonth && y === viewYear,
        weekdayIdx: i % 7,
        khmer: convertSolarToKhmerLunar(day, m, y),
        key: toKey(y, m, day),
      });
    }
    return cells;
  }, [viewMonth, viewYear]);

  const selectedKhmer = useMemo(
    () => convertSolarToKhmerLunar(selectedDate.day, selectedDate.month, selectedDate.year),
    [selectedDate]
  );
  const selectedWeekdayVi = getVietnameseWeekday(selectedDate.day, selectedDate.month, selectedDate.year);
  const selectedWeekdayIdx = (new Date(selectedDate.year, selectedDate.month - 1, selectedDate.day).getDay() + 6) % 7;
  const selectedKey = toKey(selectedDate.year, selectedDate.month, selectedDate.day);
  const refUrl = getKhmerReferenceUrl(viewYear, viewMonth);

  const goToPrevMonth = () => {
    if (viewMonth === 1) {
      if (viewYear <= 1900) return;
      setViewMonth(12);
      setViewYear(viewYear - 1);
      setYearInput(String(viewYear - 1));
    } else {
      setViewMonth(viewMonth - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 12) {
      if (viewYear >= 2100) return;
      setViewMonth(1);
      setViewYear(viewYear + 1);
      setYearInput(String(viewYear + 1));
    } else {
      setViewMonth(viewMonth + 1);
    }
  };

  const goToToday = () => {
    setViewMonth(today.month);
    setViewYear(today.year);
    setYearInput(String(today.year));
    setSelectedDate({ day: today.day, month: today.month, year: today.year });
    setLookupDateInput(
      `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`
    );
  };

  const handleYearApply = (raw: string) => {
    setYearInput(raw);
    const num = Number(raw);
    if (Number.isInteger(num) && num >= 1900 && num <= 2100) {
      setViewYear(num);
    }
  };

  const handleQuickLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(lookupDateInput);
    if (!m) return;
    const yy = Number(m[1]);
    const mm = Number(m[2]);
    const dd = Number(m[3]);
    if (yy < 1900 || yy > 2100) return;
    setViewYear(yy);
    setViewMonth(mm);
    setYearInput(String(yy));
    setSelectedDate({ day: dd, month: mm, year: yy });
    setViewMode('grid');
  };

  // Summary of Khmer lunar months spanned in this Gregorian month
  const spannedMonths = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ kh: string; vi: string }> = [];
    for (const c of calendarCells) {
      if (!c.inCurrentMonth) continue;
      if (!seen.has(c.khmer.khmerMonthKh)) {
        seen.add(c.khmer.khmerMonthKh);
        list.push({ kh: c.khmer.khmerMonthKh, vi: c.khmer.khmerMonthVi });
      }
    }
    return list;
  }, [calendarCells]);

  const monthBuddhistYear = useMemo(() => {
    const mid = calendarCells.find((c) => c.inCurrentMonth && c.day === 15);
    return mid?.khmer.buddhistYear || selectedKhmer.buddhistYear;
  }, [calendarCells, selectedKhmer.buddhistYear]);

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-amber-700 uppercase tracking-wider mb-1 font-khmer">
            ប្រតិទិនចន្ទគតិខ្មែរ · Lịch Âm - Dương Khmer (Chankitek)
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Tháng {viewMonth}, năm {viewYear}{' '}
            <span className="text-base sm:text-lg font-semibold text-amber-700 font-khmer">
              (ព.ស. {toKhmerDigits(monthBuddhistYear)} / B.E. {monthBuddhistYear})
            </span>
          </h1>
          <p className="text-sm text-slate-500 mt-1 font-khmer">
            Tháng Khmer:{' '}
            <span className="font-semibold text-slate-700">
              {spannedMonths.map((m) => `${m.kh} (${m.vi})`).join(' – ')}
            </span>
          </p>
        </div>

        {/* Navigation Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-1">
            <button
              type="button"
              onClick={goToPrevMonth}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            >
              <ChevronLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Tháng trước</span>
            </button>
            <button
              type="button"
              onClick={goToToday}
              className="px-3 py-1.5 text-sm font-semibold text-[#C1272D] hover:bg-red-50 rounded-md transition-colors whitespace-nowrap"
            >
              Hôm nay
            </button>
            <button
              type="button"
              onClick={goToNextMonth}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            >
              <span className="hidden sm:inline">Tháng sau</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <select
            aria-label="Chọn tháng"
            value={viewMonth}
            onChange={(e) => setViewMonth(Number(e.target.value))}
            className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-800"
          >
            {Array.from({ length: 12 }, (_, idx) => (
              <option key={idx + 1} value={idx + 1}>
                Tháng {idx + 1}
              </option>
            ))}
          </select>

          <input
            type="number"
            aria-label="Nhập năm"
            min={1900}
            max={2100}
            value={yearInput}
            onChange={(e) => handleYearApply(e.target.value)}
            className="w-24 bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm font-medium text-slate-800 tabular-nums"
          />
        </div>
      </div>

      {/* Reference Source Bar */}
      <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start md:items-center gap-2.5 text-xs sm:text-sm text-amber-900">
          <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 md:mt-0" />
          <span>
            Tính toán nội bộ theo chuẩn <strong>Chankitek</strong> (1900–2100, không lỗi CORS khi ngoại tuyến), đối chiếu theo{' '}
            <span className="font-semibold">khmer-lunar-calendar.com</span>.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex bg-white border border-amber-200 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'grid' ? 'bg-amber-600 text-white' : 'text-amber-900 hover:bg-amber-50'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Lưới chuẩn MY WORK
            </button>
            <button
              type="button"
              onClick={() => setViewMode('reference')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'reference' ? 'bg-amber-600 text-white' : 'text-amber-900 hover:bg-amber-50'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Khung tham chiếu trực tuyến
            </button>
          </div>
          <a
            href={refUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Mở đối chiếu
          </a>
        </div>
      </div>

      {viewMode === 'reference' ? (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Khung nhúng tham chiếu: <strong>{refUrl}</strong> (Nếu trình duyệt chặn nhúng do chính sách bảo mật <code>X-Frame-Options</code> của trang nguồn, vui lòng nhấn nút mở tab mới hoặc chuyển lại chế độ Lưới chuẩn MY WORK.)
            </span>
            <a
              href={refUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-[#C1272D] hover:underline whitespace-nowrap"
            >
              Mở trong tab mới
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
          <div className="relative h-[680px] bg-slate-100">
            <iframe
              title="Khmer Lunar Calendar Reference"
              src={refUrl}
              className="w-full h-full border-0 relative z-10 bg-white"
              sandbox="allow-scripts allow-same-origin allow-forms"
            />
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-0">
              <Globe className="w-10 h-10 text-amber-600 mb-3" />
              <p className="text-sm font-semibold text-slate-800">
                Nếu khung tham chiếu bị chặn hiển thị bởi trang nguồn
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-md">
                Một số trang web không cho phép nhúng trực tiếp trong khung iframe. Bạn có thể mở trực tiếp ở tab mới hoặc dùng Lưới chuẩn MY WORK ngay bên cạnh.
              </p>
              <div className="mt-4 flex gap-2">
                <a
                  href={refUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-lg bg-[#C1272D] text-white text-xs font-semibold hover:bg-[#A02025]"
                >
                  Mở khmer-lunar-calendar.com
                </a>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50"
                >
                  Quay lại Lưới chuẩn
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-6 items-start">
          {/* 7-column Khmer Calendar Grid */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {/* Bilingual Weekday Header */}
            <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50/80">
              {KHMER_WEEKDAYS_SHORT.map((wd, idx) => (
                <div
                  key={wd.vi}
                  className={`py-2.5 px-1 text-center ${
                    idx === 6 ? 'text-[#C1272D]' : idx === 5 ? 'text-slate-700' : 'text-slate-600'
                  }`}
                >
                  <div className="text-xs sm:text-sm font-semibold">{wd.vi}</div>
                  <div className="text-[11px] font-khmer opacity-80 leading-tight mt-0.5">{wd.kh}</div>
                </div>
              ))}
            </div>

            {/* Days */}
            <div className="grid grid-cols-7">
              {calendarCells.map((cell, idx) => {
                const isToday = cell.key === todayKey;
                const isSelected = cell.key === selectedKey;
                const isSunday = cell.weekdayIdx === 6;
                const hasHoliday = Boolean(cell.khmer.holidayNameVi);
                const isThngaiSil = cell.khmer.isThngaiSil;

                return (
                  <button
                    key={`${cell.key}-${idx}`}
                    type="button"
                    onClick={() => {
                      setSelectedDate({ day: cell.day, month: cell.month, year: cell.year });
                      setLookupDateInput(cell.key);
                      if (!cell.inCurrentMonth) {
                        setViewMonth(cell.month);
                        setViewYear(cell.year);
                        setYearInput(String(cell.year));
                      }
                    }}
                    title={`${cell.day}/${cell.month}/${cell.year} — ${formatKhmerShortDayVi(cell.khmer)} ${cell.khmer.khmerMonthVi}${cell.khmer.holidayNameVi ? ` · ${cell.khmer.holidayNameVi}` : ''}${isThngaiSil ? ' · Ngày Thngai Sil' : ''}`}
                    className={`relative min-h-[82px] sm:min-h-[104px] p-1.5 sm:p-2.5 text-left border-b border-r border-slate-100 transition-colors flex flex-col justify-between ${
                      cell.inCurrentMonth ? 'bg-white hover:bg-amber-50/40' : 'bg-slate-50/50 text-slate-400 hover:bg-slate-100/70'
                    } ${
                      isToday
                        ? 'bg-red-50/70 ring-2 ring-inset ring-[#C1272D]'
                        : isSelected
                        ? 'bg-amber-50/70 ring-2 ring-inset ring-amber-600'
                        : ''
                    }`}
                  >
                    {/* Top: Solar Day + Thngai Sil Lotus */}
                    <div className="flex items-start justify-between gap-1 w-full">
                      <span
                        className={`text-base sm:text-xl font-bold tabular-nums leading-none ${
                          !cell.inCurrentMonth
                            ? 'text-slate-400'
                            : isToday || isSunday || hasHoliday
                            ? 'text-[#C1272D]'
                            : 'text-slate-900'
                        }`}
                      >
                        {cell.day}
                      </span>
                      <div className="flex items-center gap-1">
                        {isThngaiSil && (
                          <span
                            className={`inline-flex items-center justify-center w-5 h-5 rounded-full ${
                              cell.inCurrentMonth ? 'bg-amber-100 text-amber-700' : 'bg-slate-200 text-slate-400'
                            }`}
                            title="Ngày Thngai Sil (ថ្ងៃសីល - Giữ giới)"
                          >
                            <Flower2 className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Middle holiday label */}
                    {hasHoliday && cell.inCurrentMonth && (
                      <div className="hidden sm:block text-[10px] font-semibold text-[#C1272D] truncate leading-tight mt-0.5">
                        {cell.khmer.holidayNameVi?.split(' • ')[0]}
                      </div>
                    )}

                    {/* Bottom: Khmer Day Script + Romanized */}
                    <div className="mt-auto pt-1 text-right w-full">
                      <div
                        className={`text-[11px] sm:text-xs font-khmer font-semibold leading-tight ${
                          !cell.inCurrentMonth
                            ? 'text-slate-400'
                            : isThngaiSil
                            ? 'text-amber-700'
                            : hasHoliday
                            ? 'text-[#C1272D]'
                            : 'text-slate-700'
                        }`}
                      >
                        {formatKhmerShortDay(cell.khmer)}
                      </div>
                      <div className="hidden sm:block text-[10px] text-slate-400 leading-tight mt-0.5 tabular-nums">
                        {formatKhmerShortDayVi(cell.khmer)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Khmer Calendar Legend */}
            <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 font-khmer">
                <strong className="text-slate-800">កើត (Kaeut)</strong>: Trăng tròn dần (Thượng tuần)
              </span>
              <span className="inline-flex items-center gap-1.5 font-khmer">
                <strong className="text-slate-800">រោច (Roch)</strong>: Trăng khuyết dần (Hạ tuần)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-amber-100 text-amber-700">
                  <Flower2 className="w-3 h-3" />
                </span>
                Thngai Sil (ថ្ងៃសីល - Ngày giữ giới)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#C1272D]" />
                Ngày lễ truyền thống Khmer
              </span>
            </div>
          </div>

          {/* Right Detail Panel */}
          <aside className="space-y-4">
            <AnimatePresence mode="wait">
              <motion.div
                key={selectedKey}
                initial={{ opacity: 0.6, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0.6, y: -4 }}
                transition={{ duration: 0.16 }}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
              >
                <div className="bg-gradient-to-br from-[#C1272D] to-[#991B1B] text-white px-5 py-4 text-center">
                  <p className="text-xs font-medium text-red-100 uppercase tracking-wider">
                    Tháng {selectedDate.month} năm {selectedDate.year}
                  </p>
                  <div className="text-5xl font-extrabold tabular-nums my-1 leading-none">
                    {selectedDate.day}
                  </div>
                  <p className="text-sm font-semibold">
                    {selectedWeekdayVi} ·{' '}
                    <span className="font-khmer">{KHMER_WEEKDAYS_SHORT[selectedWeekdayIdx]?.fullKh}</span>
                  </p>
                </div>

                <div className="p-5 space-y-4">
                  <div className="text-center pb-4 border-b border-slate-100">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 mb-1">
                      <Moon className="w-3.5 h-3.5" />
                      Âm lịch Khmer (Chankitek)
                    </div>
                    <p className="text-xl font-bold font-khmer text-slate-900">
                      ថ្ងៃ {formatKhmerShortDay(selectedKhmer)} ខែ{selectedKhmer.khmerMonthKh}
                    </p>
                    <p className="text-sm font-medium text-slate-600 mt-1">
                      Ngày {selectedKhmer.khmerDayNumber} {selectedKhmer.moonPhaseVi} · Tháng{' '}
                      <strong>{selectedKhmer.khmerMonthVi}</strong>
                    </p>
                  </div>

                  {/* Buddhist Era & Animal Year */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200/80 text-center">
                      <p className="text-[11px] font-medium text-amber-800">Năm Phật lịch (ព.ស. / B.E.)</p>
                      <p className="text-base font-bold text-amber-900 font-khmer mt-0.5 tabular-nums">
                        {toKhmerDigits(selectedKhmer.buddhistYear)} ({selectedKhmer.buddhistYear})
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-center">
                      <p className="text-[11px] font-medium text-slate-500">Con giáp (ឆ្នាំ)</p>
                      <p className="text-sm font-bold text-slate-900 font-khmer mt-0.5">
                        ឆ្នាំ{selectedKhmer.animalYearKh}
                      </p>
                      <p className="text-[11px] text-slate-600 mt-0.5">{selectedKhmer.animalYearVi}</p>
                    </div>
                  </div>

                  {/* Thngai Sil indicator */}
                  {selectedKhmer.isThngaiSil ? (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-2.5">
                      <Flower2 className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-bold text-amber-900 font-khmer">
                          ថ្ងៃសីល · Ngày Thngai Sil (Giữ giới Phật giáo)
                        </p>
                        <p className="text-xs text-amber-800 mt-0.5">
                          Ngày bát quan trai / lễ chùa theo truyền thống Phật giáo Nam tông Khmer.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 text-center">
                      Không phải ngày Thngai Sil (ngày giữ giới).
                    </p>
                  )}

                  {/* Traditional Holidays */}
                  {selectedKhmer.holidayNameVi && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5">
                      <Sparkles className="w-4 h-4 text-[#C1272D] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#C1272D]">Lễ hội truyền thống</p>
                        {selectedKhmer.holidayNameKh && (
                          <p className="text-sm font-khmer font-semibold text-red-900 mt-0.5 leading-relaxed">
                            {selectedKhmer.holidayNameKh}
                          </p>
                        )}
                        <p className="text-xs font-medium text-red-800 mt-0.5">
                          {selectedKhmer.holidayNameVi}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            </AnimatePresence>

            {/* Quick Date Lookup */}
            <form
              onSubmit={handleQuickLookup}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
            >
              <label className="block text-sm font-bold text-slate-900">
                Tra cứu nhanh ngày Dương → Âm Khmer
              </label>
              <div className="flex gap-2">
                <input
                  type="date"
                  min="1900-01-01"
                  max="2100-12-31"
                  value={lookupDateInput}
                  onChange={(e) => setLookupDateInput(e.target.value)}
                  className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm tabular-nums"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold transition-colors inline-flex items-center gap-1 shrink-0"
                >
                  <Search className="w-4 h-4" />
                  Xem
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}
    </div>
  );
};

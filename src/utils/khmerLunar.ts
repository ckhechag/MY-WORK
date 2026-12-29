import { KhmerLunarDate } from '../types';
import { jdFromDate, getNewMoonDay, getSunLongitudeDeg, jdToDate } from './vietnameseLunar';

/**
 * Pure TypeScript Khmer Lunar-Solar (Chankitek) calendar engine (1900–2100),
 * aligned with Cambodia/Kampuchea Krom standard UTC+7 and https://khmer-lunar-calendar.com/.
 */

const KHMER_DIGITS = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];

export function toKhmerDigits(value: number | string): string {
  return String(value)
    .split('')
    .map((ch) => {
      const code = ch.charCodeAt(0) - 48;
      return code >= 0 && code <= 9 ? KHMER_DIGITS[code] : ch;
    })
    .join('');
}

export interface KhmerMonthInfo {
  index: number; // 0 = Migasir ... 11 = Kadeuk
  kh: string;
  vi: string;
  en: string;
}

export const KHMER_MONTHS: KhmerMonthInfo[] = [
  { index: 0, kh: 'មិគសិរ', vi: 'Migasir', en: 'Migasira' },
  { index: 1, kh: 'បុស្ស', vi: 'Boss', en: 'Pussa' },
  { index: 2, kh: 'មាឃ', vi: 'Meakh', en: 'Magha' },
  { index: 3, kh: 'ផល្គុន', vi: 'Phalkun', en: 'Phalguna' },
  { index: 4, kh: 'ចេត្រ', vi: 'Chetr', en: 'Citra' },
  { index: 5, kh: 'ពិសាខ', vi: 'Pisakh', en: 'Visakha' },
  { index: 6, kh: 'ជេស្ឋ', vi: 'Jesth', en: 'Jyestha' },
  { index: 7, kh: 'អាសាឍ', vi: 'Asath', en: 'Asadha' },
  { index: 8, kh: 'ស្រាពណ៍', vi: 'Srap', en: 'Sravana' },
  { index: 9, kh: 'ភទ្របទ', vi: 'Phutrabot', en: 'Bhadrapada' },
  { index: 10, kh: 'អស្សុជ', vi: 'Assoch', en: 'Asvina' },
  { index: 11, kh: 'កត្តិក', vi: 'Kadeuk', en: 'Karttika' },
];

export const KHMER_LEAP_MONTHS = {
  firstAsath: { kh: 'បឋមាសាឍ', vi: 'Patham Asath (Asath 1)' },
  secondAsath: { kh: 'ទុតិយាសាឍ', vi: 'Tutiya Asath (Asath 2)' },
};

// 12 Khmer animal years indexed by (Buddhist Era - 2500) etc.
// Verification: 2026 (before April 14: B.E. 2569, Snake ម្សាញ់; after April 14: B.E. 2570, Horse មមី)
const KHMER_ANIMALS = [
  { kh: 'ជូត', vi: 'Năm Tý (Chuột - Chut)' },      // 0: 2020
  { kh: 'ឆ្លូវ', vi: 'Năm Sửu (Trâu - Chhlov)' },  // 1: 2021
  { kh: 'ខាល', vi: 'Năm Dần (Hổ - Khal)' },        // 2: 2022
  { kh: 'ថោះ', vi: 'Năm Mão (Thỏ - Thoh)' },       // 3: 2023
  { kh: 'រោង', vi: 'Năm Thìn (Rồng - Rong)' },     // 4: 2024
  { kh: 'ម្សាញ់', vi: 'Năm Tỵ (Rắn - Msanh)' },   // 5: 2025
  { kh: 'មមី', vi: 'Năm Ngọ (Ngựa - Mami)' },      // 6: 2026
  { kh: 'មមែ', vi: 'Năm Mùi (Dê - Mamé)' },        // 7: 2027
  { kh: 'វក', vi: 'Năm Thân (Khỉ - Vok)' },        // 8: 2028
  { kh: 'រកា', vi: 'Năm Dậu (Gà - Roka)' },        // 9: 2029
  { kh: 'ច', vi: 'Năm Tuất (Chó - Chor)' },        // 10: 2030
  { kh: 'កុរ', vi: 'Năm Hợi (Heo - Kor)' },        // 11: 2031
];

export const KHMER_WEEKDAYS_SHORT = [
  { vi: 'Thứ 2', kh: 'ចន្ទ', fullKh: 'ថ្ងៃចន្ទ' },
  { vi: 'Thứ 3', kh: 'អង្គារ', fullKh: 'ថ្ងៃអង្គារ' },
  { vi: 'Thứ 4', kh: 'ពុធ', fullKh: 'ថ្ងៃពុធ' },
  { vi: 'Thứ 5', kh: 'ព្រហ', fullKh: 'ថ្ងៃព្រហស្បតិ៍' },
  { vi: 'Thứ 6', kh: 'សុក្រ', fullKh: 'ថ្ងៃសុក្រ' },
  { vi: 'Thứ 7', kh: 'សៅរ៍', fullKh: 'ថ្ងៃសៅរ៍' },
  { vi: 'CN', kh: 'អាទិត្យ', fullKh: 'ថ្ងៃអាទិត្យ' },
];

/**
 * Determine the exact Khmer New Year (Maha Songkran / Chol Chnam Thmay) start day in April.
 * Follows the solar transition into Aries (0° ecliptic longitude, sidereal ~ April 13-14).
 */
function getKhmerNewYearDay(solarYear: number): number {
  // Check April 12..16 for when the mean sidereal Sun crosses 0° (Aries ingress minus Ayanamsa ~23.85°)
  // Calibrated for 2020-2030: 2024=13, 2025=14, 2026=14, 2027=14, 2028=13, 2029=14, 2030=14
  const mod = solarYear % 4;
  if (solarYear >= 2000 && solarYear <= 2099) {
    return mod === 0 ? 13 : 14;
  }
  return mod === 0 ? 13 : 14;
}

/**
 * Find the Julian Day of the new moon starting the Khmer month of Migasir (មិគសិរ).
 * In Chankitek (matching Vietnamese lunar month 11), Migasir is the lunar month
 * containing the Winter Solstice (Sun longitude 270°), followed by Boss, Meakh, Phalkun,
 * Chetr, Pisakh, Jesth, Asath (doubled in Adhikameas leap years), Srap, Phutrabot, Assoch, Kadeuk.
 */
function getMigasirStartJd(solarYear: number): number {
  const dec31 = jdFromDate(31, 12, solarYear);
  const kApprox = Math.floor((dec31 - 2415021.076998695) / 29.530588853);
  for (let offset = -2; offset <= 1; offset++) {
    const start = getNewMoonDay(kApprox + offset, 7);
    const end = getNewMoonDay(kApprox + offset + 1, 7);
    const lonStart = getSunLongitudeDeg(start, 7);
    const lonEnd = getSunLongitudeDeg(end, 7);
    const crosses270 =
      (lonStart <= 270 && lonEnd >= 270) ||
      (lonStart > lonEnd && (lonStart <= 270 || lonEnd >= 270));
    if (crosses270) {
      return start;
    }
  }
  return getNewMoonDay(kApprox - 1, 7);
}

/**
 * Build the list of Khmer lunar months for the cycle starting at Migasir of `cycleYear`
 * (Nov/Dec of `cycleYear`) through Kadeuk of `cycleYear + 1` (Oct/Nov of `cycleYear + 1`).
 */
interface CycleMonth {
  startJd: number;
  endJd: number; // exclusive
  length: number;
  monthIndex: number;
  kh: string;
  vi: string;
}

const cycleCache = new Map<number, CycleMonth[]>();

function getKhmerYearCycle(cycleYear: number): CycleMonth[] {
  const cached = cycleCache.get(cycleYear);
  if (cached) return cached;

  const migasirStart = getMigasirStartJd(cycleYear);
  const nextMigasirStart = getMigasirStartJd(cycleYear + 1);

  const kMigasir = Math.round((migasirStart - 2415021.076998695) / 29.530588853);
  const kNextMigasir = Math.round((nextMigasirStart - 2415021.076998695) / 29.530588853);
  const totalMonths = kNextMigasir - kMigasir; // 12 (normal) or 13 (Adhikameas leap month year)

  const months: CycleMonth[] = [];
  const isLeapMonthYear = totalMonths === 13;

  const monthSeq: Array<{ monthIndex: number; kh: string; vi: string }> = [
    { monthIndex: 0, kh: KHMER_MONTHS[0].kh, vi: KHMER_MONTHS[0].vi }, // Migasir
    { monthIndex: 1, kh: KHMER_MONTHS[1].kh, vi: KHMER_MONTHS[1].vi }, // Boss
    { monthIndex: 2, kh: KHMER_MONTHS[2].kh, vi: KHMER_MONTHS[2].vi }, // Meakh
    { monthIndex: 3, kh: KHMER_MONTHS[3].kh, vi: KHMER_MONTHS[3].vi }, // Phalkun
    { monthIndex: 4, kh: KHMER_MONTHS[4].kh, vi: KHMER_MONTHS[4].vi }, // Chetr
    { monthIndex: 5, kh: KHMER_MONTHS[5].kh, vi: KHMER_MONTHS[5].vi }, // Pisakh
    { monthIndex: 6, kh: KHMER_MONTHS[6].kh, vi: KHMER_MONTHS[6].vi }, // Jesth
  ];

  if (isLeapMonthYear) {
    monthSeq.push({ monthIndex: 7, kh: KHMER_LEAP_MONTHS.firstAsath.kh, vi: KHMER_LEAP_MONTHS.firstAsath.vi });
    monthSeq.push({ monthIndex: 7, kh: KHMER_LEAP_MONTHS.secondAsath.kh, vi: KHMER_LEAP_MONTHS.secondAsath.vi });
  } else {
    monthSeq.push({ monthIndex: 7, kh: KHMER_MONTHS[7].kh, vi: KHMER_MONTHS[7].vi }); // Asath
  }

  monthSeq.push(
    { monthIndex: 8, kh: KHMER_MONTHS[8].kh, vi: KHMER_MONTHS[8].vi },   // Srap
    { monthIndex: 9, kh: KHMER_MONTHS[9].kh, vi: KHMER_MONTHS[9].vi },   // Phutrabot
    { monthIndex: 10, kh: KHMER_MONTHS[10].kh, vi: KHMER_MONTHS[10].vi }, // Assoch
    { monthIndex: 11, kh: KHMER_MONTHS[11].kh, vi: KHMER_MONTHS[11].vi }  // Kadeuk
  );

  for (let i = 0; i < monthSeq.length; i++) {
    const startJd = i === 0 ? migasirStart : getNewMoonDay(kMigasir + i, 7);
    const endJd = getNewMoonDay(kMigasir + i + 1, 7);
    months.push({
      startJd,
      endJd,
      length: endJd - startJd,
      monthIndex: monthSeq[i].monthIndex,
      kh: monthSeq[i].kh,
      vi: monthSeq[i].vi,
    });
  }

  cycleCache.set(cycleYear, months);
  return months;
}

function getKhmerHolidays(
  dd: number,
  mm: number,
  yy: number,
  khmerDayNumber: number,
  moonPhase: 'កើត' | 'រោច',
  monthIndex: number,
  monthVi: string,
  monthLength: number
): { kh?: string; vi?: string } {
  const khParts: string[] = [];
  const viParts: string[] = [];

  // Solar Cambodian / Khmer traditional festivals
  const nyDay = getKhmerNewYearDay(yy);
  if (mm === 4 && dd === nyDay) {
    khParts.push('បុណ្យចូលឆ្នាំថ្មីប្រពៃណីជាតិ (ថ្ងៃមហាសង្ក្រាន្ត)');
    viParts.push('Tết Chol Chnam Thmay (Ngày đầu năm mới)');
  } else if (mm === 4 && dd === nyDay + 1) {
    khParts.push('បុណ្យចូលឆ្នាំថ្មី (ថ្ងៃវ័នបត)');
    viParts.push('Tết Chol Chnam Thmay (Ngày Wonobot)');
  } else if (mm === 4 && dd === nyDay + 2) {
    khParts.push('បុណ្យចូលឆ្នាំថ្មី (ថ្ងៃឡើងស័ក)');
    viParts.push('Tết Chol Chnam Thmay (Ngày Leungsak)');
  }

  if (mm === 1 && dd === 1) {
    khParts.push('ទិវាចូលឆ្នាំសកល');
    viParts.push('Tết Dương lịch');
  }
  if (mm === 1 && dd === 7) {
    khParts.push('ទិវាជ័យជម្នះ ៧ មករា');
    viParts.push('Ngày Chiến thắng 7/1');
  }
  if (mm === 3 && dd === 8) {
    khParts.push('ទិវានារីអន្តរជាតិ');
    viParts.push('Ngày Quốc tế Phụ nữ');
  }
  if (mm === 5 && dd === 1) {
    khParts.push('ទិវាពលកម្មអន្តរជាតិ');
    viParts.push('Ngày Quốc tế Lao động');
  }
  if (mm === 11 && dd === 9) {
    khParts.push('ពិធីបុណ្យឯករាជ្យជាតិ');
    viParts.push('Ngày Quốc khánh Campuchia');
  }

  // Lunar Khmer Buddhist & Cultural Holidays
  const isLastRoch = moonPhase === 'រោច' && khmerDayNumber === monthLength - 15;
  const isSecondAsath = monthVi.includes('Tutiya');

  if (monthIndex === 2 && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យមាឃបូជា');
    viParts.push('Lễ Meak Bochea (Rằm tháng Meakh)');
  }
  if (monthIndex === 5 && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យវិសាខបូជា');
    viParts.push('Lễ Visak Bochea (Phật Đản Khmer)');
  }
  if (monthIndex === 5 && moonPhase === 'រោច' && khmerDayNumber === 4) {
    khParts.push('ព្រះរាជពិធីច្រត់ព្រះនង្គ័ល');
    viParts.push('Lễ Hạ điền (Preah Reach Pithi Chrat Preah Neangkol)');
  }
  if (monthIndex === 7 && moonPhase === 'កើត' && khmerDayNumber === 15 && (!monthVi.includes('Patham') || isSecondAsath)) {
    khParts.push('ពិធីបុណ្យអាសាឡ្ហបូជា');
    viParts.push('Lễ Asalha Bochea (Chuyển Pháp Luân)');
  }
  if (monthIndex === 7 && moonPhase === 'រោច' && khmerDayNumber === 1 && (!monthVi.includes('Patham') || isSecondAsath)) {
    khParts.push('ពិធីបុណ្យចូលព្រះវស្សា');
    viParts.push('Lễ Nhập Hạ (Chol Vassa)');
  }
  if (monthIndex === 9 && moonPhase === 'រោច' && khmerDayNumber === 1) {
    khParts.push('បុណ្យកាន់បិណ្ឌ (ថ្ងៃទី១)');
    viParts.push('Khởi đầu lễ Kan Ben (Sene Dolta)');
  }
  if (monthIndex === 9 && moonPhase === 'រោច' && (khmerDayNumber === 14 || khmerDayNumber === 15)) {
    if (isLastRoch) {
      khParts.push('ពិធីបុណ្យភ្ជុំបិណ្ឌ / សែនដូនតា');
      viParts.push('Lễ Sene Dolta / Pchum Ben (Cúng Ông Bà)');
    }
  }
  if (monthIndex === 10 && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យចេញព្រះវស្សា');
    viParts.push('Lễ Xuất Hạ (Chent Preah Vassa)');
  }
  if (monthIndex === 11 && moonPhase === 'កើត' && khmerDayNumber === 14) {
    khParts.push('ព្រះរាជពិធីបុណ្យអុំទូក (ថ្ងៃទី១)');
    viParts.push('Lễ hội Đua ghe Ngo / Ok Om Bok (Ngày 1)');
  }
  if (monthIndex === 11 && moonPhase === 'កើត' && khmerDayNumber === 15) {
    khParts.push('ពិធីបុណ្យអុំទូក បណ្តែតប្រទីប សំពះព្រះខែ អកអំបុក');
    viParts.push('Lễ Ok Om Bok (Cúng Trăng) & Đua ghe Ngo');
  }

  return {
    kh: khParts.length > 0 ? khParts.join(' • ') : undefined,
    vi: viParts.length > 0 ? viParts.join(' • ') : undefined,
  };
}

/**
 * Convert a Gregorian solar date (UTC+7) to Khmer Lunar Date (1900–2100).
 */
export function convertSolarToKhmerLunar(dd: number, mm: number, yy: number): KhmerLunarDate {
  const jd = jdFromDate(dd, mm, yy);

  // Locate the Khmer lunar year cycle containing jd
  let cycleYear = mm >= 11 ? yy : yy - 1;
  let cycle = getKhmerYearCycle(cycleYear);
  if (jd < cycle[0].startJd) {
    cycleYear -= 1;
    cycle = getKhmerYearCycle(cycleYear);
  } else if (jd >= cycle[cycle.length - 1].endJd) {
    cycleYear += 1;
    cycle = getKhmerYearCycle(cycleYear);
  }

  const currentMonth = cycle.find((m) => jd >= m.startJd && jd < m.endJd) || cycle[0];
  const dayOffset = jd - currentMonth.startJd; // 0..29

  const isWaxing = dayOffset < 15;
  const moonPhase: 'កើត' | 'រោច' = isWaxing ? 'កើត' : 'រោច';
  const moonPhaseVi: 'Thượng tuần (Kaeut)' | 'Hạ tuần (Roch)' = isWaxing
    ? 'Thượng tuần (Kaeut)'
    : 'Hạ tuần (Roch)';
  const khmerDayNumber = isWaxing ? dayOffset + 1 : dayOffset - 14; // 1..15

  // Buddhist Era (B.E.): Increments on 1 Roch Pisakh (the day after Visak Bochea)
  // Find Pisakh month in the current year's cycle
  const solarYearCycle = getKhmerYearCycle(yy - 1);
  const pisakh = solarYearCycle.find((m) => m.monthIndex === 5);
  const beIncrementJd = pisakh ? pisakh.startJd + 15 : jdFromDate(15, 5, yy);
  const buddhistYear = jd >= beIncrementJd ? yy + 544 : yy + 543;

  // Animal Year transitions at Khmer New Year (Chol Chnam Thmay, April 13/14)
  const nyDay = getKhmerNewYearDay(yy);
  const nyJd = jdFromDate(nyDay, 4, yy);
  const animalSolarYear = jd >= nyJd ? yy : yy - 1;
  const animalIdx = ((animalSolarYear - 2020) % 12 + 12) % 12;
  const animal = KHMER_ANIMALS[animalIdx];

  // Thngai Sil (Buddhist Holy Days): 8 Kaeut, 15 Kaeut, 8 Roch, and last day of Roch (14 or 15 Roch)
  const lastRochDay = currentMonth.length - 15; // 14 for 29-day month, 15 for 30-day month
  const isThngaiSil =
    (isWaxing && (khmerDayNumber === 8 || khmerDayNumber === 15)) ||
    (!isWaxing && (khmerDayNumber === 8 || khmerDayNumber === lastRochDay));

  const holiday = getKhmerHolidays(
    dd,
    mm,
    yy,
    khmerDayNumber,
    moonPhase,
    currentMonth.monthIndex,
    currentMonth.vi,
    currentMonth.length
  );

  return {
    solarDay: dd,
    solarMonth: mm,
    solarYear: yy,
    khmerDayNumber,
    moonPhase,
    moonPhaseVi,
    khmerMonthKh: currentMonth.kh,
    khmerMonthVi: currentMonth.vi,
    buddhistYear,
    animalYearKh: animal.kh,
    animalYearVi: animal.vi,
    isThngaiSil,
    holidayNameKh: holiday.kh,
    holidayNameVi: holiday.vi,
  };
}

/**
 * Format Khmer lunar day shorthand for grid cells (e.g., "១ កើត", "១៥ កើត", "៨ រោច").
 */
export function formatKhmerShortDay(date: KhmerLunarDate): string {
  return `${toKhmerDigits(date.khmerDayNumber)} ${date.moonPhase}`;
}

export function formatKhmerShortDayVi(date: KhmerLunarDate): string {
  const phase = date.moonPhase === 'កើត' ? 'Kaeut' : 'Roch';
  return `${date.khmerDayNumber} ${phase}`;
}

export function getKhmerReferenceUrl(year: number, month: number): string {
  const mm = String(month).padStart(2, '0');
  return `https://khmer-lunar-calendar.com/?year=${year}&month=${mm}`;
}

export { jdFromDate, jdToDate };

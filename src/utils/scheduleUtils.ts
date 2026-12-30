import { parseCardDateKey } from './archiveUtils';

export type ShiftType = 'D' | 'S' | 'N' | '/' | 'H';

export const VALID_SHIFTS: ShiftType[] = ['D', 'S', 'N', '/', 'H'];

export interface ScheduledDay {
  date: string;    // "YYYY-MM-DD"
  shift: ShiftType;
  blockId: string; // 同一サイクル行をまとめるID（例: "blk-2027-01-01"）
}

export interface ScheduleBlock {
  blockId: string;
  dates: string[];
  days: ScheduledDay[];
}

export const isValidShiftType = (value: unknown): value is ShiftType => {
  return typeof value === 'string' && (VALID_SHIFTS as string[]).includes(value);
};

export const normalizeShiftType = (shift: string): ShiftType | null => {
  const s = String(shift || '').trim();
  if (s === 'D' || s.includes('日勤')) return 'D';
  if (s === 'S' || s.includes('遅番')) return 'S';
  if (s === '/' || s.includes('夜勤明け') || s.includes('明け')) return '/';
  if (s === 'N' || s.includes('夜勤')) return 'N';
  if (s === 'H' || s.includes('休日') || s.includes('休')) return 'H';
  return null;
};

/**
 * scheduledDays マップを安全にサニタイズする（未存在時は {} を返す）。
 */
export const cleanScheduledDaysMap = (raw: unknown): Record<string, ScheduledDay> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean: Record<string, ScheduledDay> = {};
  Object.entries(raw as Record<string, any>).forEach(([key, val]) => {
    if (!val || typeof val !== 'object') return;
    const dateCandidate = typeof val.date === 'string' ? val.date : key;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateCandidate)) return;
    const shift = normalizeShiftType(val.shift);
    if (!shift) return;
    const blockId = typeof val.blockId === 'string' && val.blockId.trim().length > 0
      ? val.blockId.trim()
      : `blk-${dateCandidate}`;
    clean[dateCandidate] = {
      date: dateCandidate,
      shift,
      blockId
    };
  });
  return clean;
};

/**
 * すべての scheduledDays を blockId ごとに集約し、先頭日付昇順で返す。
 */
export const getOrderedScheduleBlocks = (
  scheduledDays: Record<string, ScheduledDay>
): ScheduleBlock[] => {
  const map = new Map<string, ScheduledDay[]>();
  Object.values(scheduledDays || {}).forEach((day) => {
    if (!day || !day.date || !day.blockId) return;
    const list = map.get(day.blockId) || [];
    list.push(day);
    map.set(day.blockId, list);
  });

  const blocks: ScheduleBlock[] = [];
  map.forEach((days, blockId) => {
    const sortedDays = [...days].sort((a, b) => a.date.localeCompare(b.date));
    blocks.push({
      blockId,
      dates: sortedDays.map((d) => d.date),
      days: sortedDays
    });
  });

  return blocks.sort((a, b) => (a.dates[0] || '').localeCompare(b.dates[0] || ''));
};

/**
 * 指定日が属するブロックの全日付（月またぎ含む）を昇順で返す。
 */
export const getBlockDatesByBlockId = (
  scheduledDays: Record<string, ScheduledDay>,
  blockId: string
): string[] => {
  return Object.values(scheduledDays || {})
    .filter((d) => d.blockId === blockId)
    .map((d) => d.date)
    .sort((a, b) => a.localeCompare(b));
};

/**
 * 指定した年・月の日数を返す（month は 1〜12）。
 */
export const getDaysInMonth = (year: number, month: number): number => {
  return new Date(year, month, 0).getDate();
};

/**
 * 指定した年・月の全日付文字列配列（"YYYY-MM-01" 〜 末日）を返す。
 */
export const getMonthDateStrings = (yearMonth: string): string[] => {
  const parts = yearMonth.split('-');
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) return [];
  const totalDays = getDaysInMonth(year, month);
  const mm = String(month).padStart(2, '0');
  const result: string[] = [];
  for (let d = 1; d <= totalDays; d++) {
    result.push(`${year}-${mm}-${String(d).padStart(2, '0')}`);
  }
  return result;
};

/**
 * 指定日の前日（"YYYY-MM-DD"）をローカル日付ベースで返す。
 */
export const getPrevDateString = (dateStr: string): string => {
  const parsed = parseCardDateKey(dateStr);
  const prev = new Date(parsed.year, parsed.month - 1, parsed.day - 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-${String(prev.getDate()).padStart(2, '0')}`;
};

const isConsecutiveDay = (prevDateStr: string, currDateStr: string): boolean => {
  return getPrevDateString(currDateStr) === prevDateStr;
};

const isHolidayShift = (shift: ShiftType): boolean => shift === 'H';

/**
 * 1ヶ月分のシフト割り当てに対して、勤務系（D/S/N//）と休日（H）の切り替わり、
 * 非連続日、および1行最大 maxDaysPerBlock（デフォルト5日）を目安に
 * 自動で blockId を採番してグルーピングする。
 * attachFirstToPrevBlockId が指定されていれば、1日から始まる先頭ブロックにその blockId を付与する。
 */
export const autoGroupMonthShifts = (
  monthShifts: Array<{ date: string; shift: ShiftType }>,
  options?: {
    attachFirstToPrevBlockId?: string | null;
    maxDaysPerBlock?: number;
  }
): ScheduledDay[] => {
  const maxDays = options?.maxDaysPerBlock ?? 5;
  const attachPrevId = options?.attachFirstToPrevBlockId || null;

  const sorted = [...monthShifts].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return [];

  const result: ScheduledDay[] = [];
  let currentBlockId = attachPrevId && sorted[0].date.endsWith('-01')
    ? attachPrevId
    : `blk-${sorted[0].date}`;
  let currentCount = 0;

  sorted.forEach((item, idx) => {
    if (idx === 0) {
      result.push({ date: item.date, shift: item.shift, blockId: currentBlockId });
      currentCount = 1;
      return;
    }

    const prev = sorted[idx - 1];
    const consecutive = isConsecutiveDay(prev.date, item.date);
    const shiftKindChanged = isHolidayShift(prev.shift) !== isHolidayShift(item.shift);
    const reachedMax = currentCount >= maxDays;

    // 勤務系 <-> 休日の切り替わり、日付の飛び、または最大日数到達で新ブロックへ
    if (!consecutive || shiftKindChanged || reachedMax) {
      currentBlockId = `blk-${item.date}`;
      currentCount = 1;
    } else {
      currentCount++;
    }

    result.push({ date: item.date, shift: item.shift, blockId: currentBlockId });
  });

  return result;
};

/**
 * 既存の月内 ScheduledDay 配列において、splitDate の位置でブロックを分割する。
 * splitDate 以降で元の blockId を持つ要素に新しい blockId (`blk-${splitDate}`) を割り当てる。
 */
export const splitScheduledBlockAt = (
  days: ScheduledDay[],
  splitDate: string
): ScheduledDay[] => {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const target = sorted.find((d) => d.date === splitDate);
  if (!target) return sorted;
  const oldBlockId = target.blockId;
  const newBlockId = `blk-${splitDate}`;

  return sorted.map((d) => {
    if (d.blockId === oldBlockId && d.date >= splitDate) {
      return { ...d, blockId: newBlockId };
    }
    return d;
  });
};

/**
 * 連続する2つのブロック（prevBlockId と nextBlockId）を prevBlockId に統合する。
 */
export const mergeScheduledBlocks = (
  days: ScheduledDay[],
  prevBlockId: string,
  nextBlockId: string
): ScheduledDay[] => {
  if (prevBlockId === nextBlockId) return days;
  return days.map((d) => (d.blockId === nextBlockId ? { ...d, blockId: prevBlockId } : d));
};

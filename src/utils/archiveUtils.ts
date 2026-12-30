export interface ParsedCardDate {
  year: number;
  month: number;
  day: number;
  yearMonth: string;      // "YYYY-MM"
  normalizedDate: string; // "YYYY-MM-DD"
}

export interface ArchiveCardEntry {
  dateKey: string;
  parsed: ParsedCardDate;
  card: any;
}

export interface ArchiveCycleRow {
  cycle: any;
  cycleId: string;
  entries: ArchiveCardEntry[];
  firstDate: string;
  timestamp: number;
}

export interface ArchiveMonthGroup {
  year: number;
  month: number;
  yearMonth: string; // "YYYY-MM"
  rows: ArchiveCycleRow[];
}

/**
 * カードの日付キー（例: "2026-12-31"）を安全にパースする。
 * 万が一 YYYY-MM-DD 形式でないレガシーなキーが存在してもクラッシュせず、
 * サイクルの timestamp（または現在時刻）からローカル日付でフォールバック補完する。
 */
export const parseCardDateKey = (dateKey: string, fallbackTimestamp?: number): ParsedCardDate => {
  if (typeof dateKey === 'string') {
    const trimmed = dateKey.trim();
    const match = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (match) {
      const year = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      const day = parseInt(match[3], 10);
      if (year >= 1970 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const mm = String(month).padStart(2, '0');
        const dd = String(day).padStart(2, '0');
        return {
          year,
          month,
          day,
          yearMonth: `${year}-${mm}`,
          normalizedDate: `${year}-${mm}-${dd}`
        };
      }
    }
  }

  const ts = typeof fallbackTimestamp === 'number' && !Number.isNaN(fallbackTimestamp)
    ? fallbackTimestamp
    : Date.now();
  const fallback = new Date(ts);
  const year = fallback.getFullYear();
  const month = fallback.getMonth() + 1;
  const day = fallback.getDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    year,
    month,
    day,
    yearMonth: `${year}-${mm}`,
    normalizedDate: `${year}-${mm}-${dd}`
  };
};

/**
 * ローカル日付ベースで指定日の翌日（YYYY-MM-DD）を返す。
 * UTC解釈によるJSTでの日付ズレを防止する。
 */
export const getNextDateString = (dateStr: string, fallbackDate?: string): string => {
  const match = typeof dateStr === 'string' ? dateStr.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/) : null;
  if (match) {
    const y = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    const d = parseInt(match[3], 10);
    if (!Number.isNaN(y) && !Number.isNaN(m) && !Number.isNaN(d)) {
      const nextDate = new Date(y, m - 1, d + 1);
      return `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}-${String(nextDate.getDate()).padStart(2, '0')}`;
    }
  }
  if (fallbackDate) return fallbackDate;
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/**
 * archivedCycles / scheduledDays / activeCards 内に1枚以上存在するすべての年 ＋ 現在年を
 * 重複なく昇順で抽出する。
 */
export const extractAvailableArchiveYears = (
  archivedCycles: any[],
  currentYear: number,
  scheduledDays?: Record<string, { date: string; shift: string; blockId: string }>,
  activeCards?: Record<string, any>
): number[] => {
  const yearSet = new Set<number>([currentYear]);
  (archivedCycles || []).forEach((cycle: any) => {
    if (!cycle || !cycle.cards || typeof cycle.cards !== 'object') return;
    Object.keys(cycle.cards).forEach((dateKey) => {
      const parsed = parseCardDateKey(dateKey, cycle.timestamp);
      yearSet.add(parsed.year);
    });
  });
  Object.keys(scheduledDays || {}).forEach((dateKey) => {
    const parsed = parseCardDateKey(dateKey);
    yearSet.add(parsed.year);
  });
  Object.keys(activeCards || {}).forEach((dateKey) => {
    const parsed = parseCardDateKey(dateKey);
    yearSet.add(parsed.year);
  });
  return Array.from(yearSet).sort((a, b) => a - b);
};

/**
 * 指定年（selectedYear）に一致するアーカイブカードを抽出し、
 * 月（1〜12昇順）＞ サイクル行（日付昇順）＞ カード（日付昇順）でグルーピングする。
 * 年跨ぎ・月跨ぎサイクルは各カードの日付に応じて該当の年・月へ分割表示しつつ、
 * 行の元サイクル（cycle）参照を保持する。
 */
export const groupArchivedCyclesByYear = (
  archivedCycles: any[],
  selectedYear: number
): ArchiveMonthGroup[] => {
  const monthMap = new Map<string, ArchiveMonthGroup>();

  (archivedCycles || []).forEach((cycle: any, cycleIdx: number) => {
    if (!cycle || !cycle.cards || typeof cycle.cards !== 'object') return;
    const cycleId = String(cycle.cycleId || `cycle-${cycle.timestamp || cycleIdx}`);
    const timestamp = typeof cycle.timestamp === 'number' ? cycle.timestamp : 0;

    // このサイクル内のカードを (yearMonth) ごとに仕分け（selectedYear に一致するもののみ）
    const entriesByMonth = new Map<string, ArchiveCardEntry[]>();
    Object.entries(cycle.cards).forEach(([dateKey, card]) => {
      const parsed = parseCardDateKey(dateKey, timestamp);
      if (parsed.year !== selectedYear) return;
      const list = entriesByMonth.get(parsed.yearMonth) || [];
      list.push({ dateKey, parsed, card });
      entriesByMonth.set(parsed.yearMonth, list);
    });

    entriesByMonth.forEach((entries, yearMonth) => {
      entries.sort((a, b) => a.parsed.normalizedDate.localeCompare(b.parsed.normalizedDate));
      const { year, month } = entries[0].parsed;
      let group = monthMap.get(yearMonth);
      if (!group) {
        group = { year, month, yearMonth, rows: [] };
        monthMap.set(yearMonth, group);
      }
      group.rows.push({
        cycle,
        cycleId,
        entries,
        firstDate: entries[0].parsed.normalizedDate,
        timestamp
      });
    });
  });

  const sortedGroups = Array.from(monthMap.values()).sort((a, b) =>
    a.yearMonth.localeCompare(b.yearMonth)
  );

  sortedGroups.forEach((group) => {
    group.rows.sort((a, b) => {
      const dateCmp = a.firstDate.localeCompare(b.firstDate);
      if (dateCmp !== 0) return dateCmp;
      return a.timestamp - b.timestamp;
    });
  });

  return sortedGroups;
};

/**
 * KPI 自動連動用：archivedCycles と現在アクティブな cards から、
 * 指定した YYYY-MM に厳密一致するカードのみを抽出する（異なる年の同月混在を防止）。
 */
export const filterCardsByYearMonth = (
  archivedCycles: any[],
  activeCards: Record<string, any>,
  targetYearMonth: string
): Record<string, any> => {
  const monthlyCards: Record<string, any> = {};

  (archivedCycles || []).forEach((cycle: any) => {
    if (!cycle || !cycle.cards || typeof cycle.cards !== 'object') return;
    Object.entries(cycle.cards).forEach(([dateKey, card]) => {
      const parsed = parseCardDateKey(dateKey, cycle.timestamp);
      if (parsed.yearMonth === targetYearMonth) {
        monthlyCards[parsed.normalizedDate] = card;
      }
    });
  });

  Object.entries(activeCards || {}).forEach(([dateKey, card]) => {
    const parsed = parseCardDateKey(dateKey);
    if (parsed.yearMonth === targetYearMonth) {
      monthlyCards[parsed.normalizedDate] = card;
    }
  });

  return monthlyCards;
};

export interface ArchiveOverviewTile {
  dateKey: string;
  parsed: ParsedCardDate;
  source: 'archived' | 'scheduled' | 'manual';
  card: any | null;
  shift: string;
  isPlanned: boolean;
  blockId?: string;
  archivedCycle?: any;
}

export interface ArchiveOverviewRow {
  rowKey: string;
  source: 'archived' | 'scheduled' | 'manual';
  firstDate: string;
  timestamp: number;
  tiles: ArchiveOverviewTile[];
}

export interface ArchiveOverviewMonthGroup {
  year: number;
  month: number;
  yearMonth: string; // "YYYY-MM"
  rows: ArchiveOverviewRow[];
}

/**
 * ARCHIVE 画面の「月間シフト俯瞰マップ」用に、以下3ソースを統合して
 * 指定年（selectedYear）の 月昇順 ＞ ブロック行昇順 ＞ 日付昇順 で返す。
 * 1. archivedCycles（既存アーカイブ）
 * 2. scheduledDays（シフト予定：activeCards に実体があればヒートマップ、無ければ空枠タイル）
 * 3. activeCards のうち上記1・2に属さない手動発行カード
 */
export const buildArchiveOverviewByYear = (
  archivedCycles: any[],
  scheduledDays: Record<string, { date: string; shift: string; blockId: string }>,
  activeCards: Record<string, any>,
  selectedYear: number
): ArchiveOverviewMonthGroup[] => {
  const monthMap = new Map<string, ArchiveOverviewMonthGroup>();
  const archivedDateSet = new Set<string>();
  const scheduledDateSet = new Set<string>();

  const ensureMonthGroup = (year: number, month: number, yearMonth: string): ArchiveOverviewMonthGroup => {
    let group = monthMap.get(yearMonth);
    if (!group) {
      group = { year, month, yearMonth, rows: [] };
      monthMap.set(yearMonth, group);
    }
    return group;
  };

  // 1. 既存の archivedCycles をそのまま展開（最優先で互換表示）
  (archivedCycles || []).forEach((cycle: any, cycleIdx: number) => {
    if (!cycle || !cycle.cards || typeof cycle.cards !== 'object') return;
    const cycleId = String(cycle.cycleId || `cycle-${cycle.timestamp || cycleIdx}`);
    const timestamp = typeof cycle.timestamp === 'number' ? cycle.timestamp : 0;

    const tilesByMonth = new Map<string, ArchiveOverviewTile[]>();
    Object.entries(cycle.cards).forEach(([dateKey, card]) => {
      const parsed = parseCardDateKey(dateKey, timestamp);
      archivedDateSet.add(parsed.normalizedDate);
      if (parsed.year !== selectedYear) return;
      const list = tilesByMonth.get(parsed.yearMonth) || [];
      list.push({
        dateKey,
        parsed,
        source: 'archived',
        card,
        shift: (card as any)?.currentShift || '',
        isPlanned: false,
        archivedCycle: cycle
      });
      tilesByMonth.set(parsed.yearMonth, list);
    });

    tilesByMonth.forEach((tiles, yearMonth) => {
      tiles.sort((a, b) => a.parsed.normalizedDate.localeCompare(b.parsed.normalizedDate));
      const { year, month } = tiles[0].parsed;
      const group = ensureMonthGroup(year, month, yearMonth);
      group.rows.push({
        rowKey: `archived-${yearMonth}-${cycleId}`,
        source: 'archived',
        firstDate: tiles[0].parsed.normalizedDate,
        timestamp,
        tiles
      });
    });
  });

  // 2. scheduledDays を (yearMonth, blockId) 単位でグルーピング（archivedCycles にある日は除外）
  const scheduledBlocksByMonth = new Map<string, Map<string, ArchiveOverviewTile[]>>();
  Object.values(scheduledDays || {}).forEach((sched) => {
    if (!sched || !sched.date || !sched.blockId) return;
    const parsed = parseCardDateKey(sched.date);
    if (archivedDateSet.has(parsed.normalizedDate)) return;
    scheduledDateSet.add(parsed.normalizedDate);
    if (parsed.year !== selectedYear) return;

    const cardEntity = activeCards?.[parsed.normalizedDate] || activeCards?.[sched.date] || null;
    const tile: ArchiveOverviewTile = {
      dateKey: parsed.normalizedDate,
      parsed,
      source: 'scheduled',
      card: cardEntity,
      shift: cardEntity?.currentShift || sched.shift,
      isPlanned: !cardEntity,
      blockId: sched.blockId
    };

    let blockMap = scheduledBlocksByMonth.get(parsed.yearMonth);
    if (!blockMap) {
      blockMap = new Map();
      scheduledBlocksByMonth.set(parsed.yearMonth, blockMap);
    }
    const list = blockMap.get(sched.blockId) || [];
    list.push(tile);
    blockMap.set(sched.blockId, list);
  });

  scheduledBlocksByMonth.forEach((blockMap, yearMonth) => {
    blockMap.forEach((tiles, blockId) => {
      tiles.sort((a, b) => a.parsed.normalizedDate.localeCompare(b.parsed.normalizedDate));
      const { year, month } = tiles[0].parsed;
      const group = ensureMonthGroup(year, month, yearMonth);
      group.rows.push({
        rowKey: `scheduled-${yearMonth}-${blockId}`,
        source: 'scheduled',
        firstDate: tiles[0].parsed.normalizedDate,
        timestamp: 0,
        tiles
      });
    });
  });

  // 3. archivedCycles にも scheduledDays にも属さない手動発行 cards を月別にまとめる
  const manualTilesByMonth = new Map<string, ArchiveOverviewTile[]>();
  Object.entries(activeCards || {}).forEach(([dateKey, card]) => {
    if (!card) return;
    const parsed = parseCardDateKey(dateKey);
    if (archivedDateSet.has(parsed.normalizedDate) || scheduledDateSet.has(parsed.normalizedDate)) return;
    if (parsed.year !== selectedYear) return;

    const list = manualTilesByMonth.get(parsed.yearMonth) || [];
    list.push({
      dateKey,
      parsed,
      source: 'manual',
      card,
      shift: card.currentShift || '',
      isPlanned: false
    });
    manualTilesByMonth.set(parsed.yearMonth, list);
  });

  manualTilesByMonth.forEach((tiles, yearMonth) => {
    tiles.sort((a, b) => a.parsed.normalizedDate.localeCompare(b.parsed.normalizedDate));
    const { year, month } = tiles[0].parsed;
    const group = ensureMonthGroup(year, month, yearMonth);
    group.rows.push({
      rowKey: `manual-${yearMonth}`,
      source: 'manual',
      firstDate: tiles[0].parsed.normalizedDate,
      timestamp: 0,
      tiles
    });
  });

  const sortedGroups = Array.from(monthMap.values()).sort((a, b) =>
    a.yearMonth.localeCompare(b.yearMonth)
  );

  sortedGroups.forEach((group) => {
    group.rows.sort((a, b) => {
      const dateCmp = a.firstDate.localeCompare(b.firstDate);
      if (dateCmp !== 0) return dateCmp;
      return a.timestamp - b.timestamp;
    });
  });

  return sortedGroups;
};

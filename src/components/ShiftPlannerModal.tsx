import React, { useEffect, useMemo, useState } from 'react';
import {
  autoGroupMonthShifts,
  getMonthDateStrings,
  getPrevDateString,
  mergeScheduledBlocks,
  ScheduledDay,
  ShiftType,
  splitScheduledBlockAt,
  VALID_SHIFTS
} from '../utils/scheduleUtils';

interface ShiftPlannerModalProps {
  initialYearMonth: string; // "YYYY-MM"
  scheduledDays: Record<string, ScheduledDay>;
  existingCards: Record<string, any>;
  onSave: (
    targetYearMonth: string,
    updatedMonthDays: ScheduledDay[],
    syncExistingCardShifts: boolean
  ) => void;
  onClose: () => void;
}

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

const shiftYearMonthLocal = (ym: string, delta: number): string => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const formatYearMonthJP = (ym: string): string => {
  const [y, m] = ym.split('-').map(Number);
  return `${y}年${m}月`;
};

const getShiftCssSuffix = (shift: ShiftType): string => (shift === '/' ? 'slash' : shift);

export const ShiftPlannerModal: React.FC<ShiftPlannerModalProps> = ({
  initialYearMonth,
  scheduledDays,
  existingCards,
  onSave,
  onClose
}) => {
  const [targetMonth, setTargetMonth] = useState<string>(initialYearMonth);
  const [step, setStep] = useState<1 | 2>(1);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(true);

  const monthDates = useMemo(() => getMonthDateStrings(targetMonth), [targetMonth]);
  const [selectedDate, setSelectedDate] = useState<string>(() => monthDates[0] || `${initialYearMonth}-01`);

  // Step 1: 日付 -> ShiftType のマップ
  const [draftShifts, setDraftShifts] = useState<Record<string, ShiftType>>({});
  // Step 2: ブロックID付きの月内配列
  const [draftGroupedDays, setDraftGroupedDays] = useState<ScheduledDay[]>([]);
  // 前月末への結合トグル
  const [attachToPrevMonth, setAttachToPrevMonth] = useState<boolean>(false);

  // 前月末日の予定が存在するか
  const prevMonthLastDate = useMemo(() => {
    if (monthDates.length === 0) return null;
    return getPrevDateString(monthDates[0]);
  }, [monthDates]);

  const prevMonthLastScheduled = prevMonthLastDate ? scheduledDays[prevMonthLastDate] || null : null;

  // 対象月が変わったら既存の scheduledDays からドラフトを初期化
  useEffect(() => {
    const dates = getMonthDateStrings(targetMonth);
    const initialShifts: Record<string, ShiftType> = {};
    const existingGrouped: ScheduledDay[] = [];

    dates.forEach((d) => {
      const existing = scheduledDays[d];
      if (existing) {
        initialShifts[d] = existing.shift;
        existingGrouped.push({ ...existing });
      }
    });

    setDraftShifts(initialShifts);
    setDraftGroupedDays(existingGrouped);
    setSelectedDate(dates[0] || `${targetMonth}-01`);
    setStep(1);

    // 1日がすでに前月末の blockId と同じであれば結合ONで初期化
    const firstDate = dates[0];
    const prevDate = firstDate ? getPrevDateString(firstDate) : null;
    const prevSched = prevDate ? scheduledDays[prevDate] : null;
    const firstSched = firstDate ? scheduledDays[firstDate] : null;
    setAttachToPrevMonth(Boolean(prevSched && firstSched && firstSched.blockId === prevSched.blockId));
  }, [targetMonth, scheduledDays]);

  const firstWeekdayOffset = useMemo(() => {
    if (monthDates.length === 0) return 0;
    const [y, m, d] = monthDates[0].split('-').map(Number);
    return new Date(y, m - 1, d).getDay();
  }, [monthDates]);

  const assignedCount = Object.keys(draftShifts).length;

  // Step 1: スタンプ適用
  const handleStamp = (shift: ShiftType | null) => {
    if (!selectedDate) return;
    setDraftShifts((prev) => {
      const next = { ...prev };
      if (shift === null) {
        delete next[selectedDate];
      } else {
        next[selectedDate] = shift;
      }
      return next;
    });

    if (autoAdvance) {
      const idx = monthDates.indexOf(selectedDate);
      if (idx >= 0 && idx < monthDates.length - 1) {
        setSelectedDate(monthDates[idx + 1]);
      }
    }
  };

  // Step 1 の draftShifts から Step 2 のドラフト配列を同期構築
  const buildSyncedGroupedDays = (forceAutoGroup = false, nextAttachToPrev = attachToPrevMonth): ScheduledDay[] => {
    const entries = monthDates
      .filter((d) => Boolean(draftShifts[d]))
      .map((d) => ({ date: d, shift: draftShifts[d] }));

    if (entries.length === 0) return [];

    const prevBlockId = nextAttachToPrev && prevMonthLastScheduled
      ? prevMonthLastScheduled.blockId
      : null;

    if (forceAutoGroup) {
      return autoGroupMonthShifts(entries, {
        attachFirstToPrevBlockId: prevBlockId,
        maxDaysPerBlock: 5
      });
    }

    // すでに手動調整済みのブロック構造があれば可能な限り維持し、未設定日がある場合は自動区切り
    const existingMap = new Map(draftGroupedDays.map((d) => [d.date, d]));
    const allHaveBlock = entries.every((e) => existingMap.has(e.date));
    if (allHaveBlock && draftGroupedDays.length === entries.length) {
      const synced = entries.map((e) => ({
        date: e.date,
        shift: e.shift,
        blockId: existingMap.get(e.date)!.blockId
      }));
      // 先頭ブロックと前月末結合トグルの整合性を合わせる
      if (synced.length > 0 && synced[0].date === monthDates[0] && prevMonthLastScheduled) {
        const firstOldBlockId = synced[0].blockId;
        if (nextAttachToPrev && firstOldBlockId !== prevMonthLastScheduled.blockId) {
          return synced.map((d) =>
            d.blockId === firstOldBlockId ? { ...d, blockId: prevMonthLastScheduled.blockId } : d
          );
        }
        if (!nextAttachToPrev && firstOldBlockId === prevMonthLastScheduled.blockId) {
          const detachedId = `blk-${synced[0].date}`;
          return synced.map((d) =>
            d.blockId === firstOldBlockId ? { ...d, blockId: detachedId } : d
          );
        }
      }
      return synced;
    }

    return autoGroupMonthShifts(entries, {
      attachFirstToPrevBlockId: prevBlockId,
      maxDaysPerBlock: 5
    });
  };

  const handleGoToStep2 = () => {
    const synced = buildSyncedGroupedDays(false, attachToPrevMonth);
    setDraftGroupedDays(synced);
    setStep(2);
  };

  const handleAutoGroup = () => {
    const grouped = buildSyncedGroupedDays(true, attachToPrevMonth);
    setDraftGroupedDays(grouped);
  };

  const handleToggleAttachPrev = (checked: boolean) => {
    setAttachToPrevMonth(checked);
    if (!prevMonthLastScheduled || draftGroupedDays.length === 0) return;
    const firstDay = draftGroupedDays[0];
    if (firstDay.date !== monthDates[0]) return;

    const currentFirstBlockId = firstDay.blockId;
    const targetBlockId = checked ? prevMonthLastScheduled.blockId : `blk-${firstDay.date}`;
    setDraftGroupedDays((prev) =>
      prev.map((d) => (d.blockId === currentFirstBlockId ? { ...d, blockId: targetBlockId } : d))
    );
  };

  // Step 2 のブロック行リスト構築
  const groupedBlocks = useMemo(() => {
    const map = new Map<string, ScheduledDay[]>();
    const order: string[] = [];
    const sorted = [...draftGroupedDays].sort((a, b) => a.date.localeCompare(b.date));
    sorted.forEach((d) => {
      if (!map.has(d.blockId)) {
        map.set(d.blockId, []);
        order.push(d.blockId);
      }
      map.get(d.blockId)!.push(d);
    });
    return order.map((blockId) => ({
      blockId,
      days: map.get(blockId)!
    }));
  }, [draftGroupedDays]);

  const handleSplitAt = (splitDate: string) => {
    setDraftGroupedDays((prev) => splitScheduledBlockAt(prev, splitDate));
  };

  const handleMergeWithPrev = (prevBlockId: string, nextBlockId: string) => {
    setDraftGroupedDays((prev) => mergeScheduledBlocks(prev, prevBlockId, nextBlockId));
  };

  const handleSavePlanner = () => {
    const finalDays = step === 2 ? draftGroupedDays : buildSyncedGroupedDays(false, attachToPrevMonth);

    // すでに生成済みの cards[date] でシフトが変わっている日を検出
    const changedGeneratedDates = finalDays.filter((d) => {
      const card = existingCards[d.date];
      return card && card.currentShift && card.currentShift !== d.shift;
    });

    let syncExistingCardShifts = false;
    if (changedGeneratedDates.length > 0) {
      const previewList = changedGeneratedDates
        .slice(0, 5)
        .map((d) => `${d.date.slice(5).replace('-', '/')} (${existingCards[d.date].currentShift} → ${d.shift})`)
        .join(', ');
      const suffix = changedGeneratedDates.length > 5 ? ` 他${changedGeneratedDates.length - 5}件` : '';
      const ok = window.confirm(
        `すでに作成済みのカード（${previewList}${suffix}）のシフトが変更されています。\n\nカードのシフト表記もあわせて更新しますか？\n（OK: シフト表記を同期更新 / キャンセル: 予定のみ更新）`
      );
      syncExistingCardShifts = ok;
    }

    onSave(targetMonth, finalDays, syncExistingCardShifts);
    onClose();
  };

  return (
    <div className="modal-overlay shift-planner-overlay" onClick={onClose}>
      <div className="modal-content shift-planner-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="shift-planner-header">
          <div className="shift-planner-title-wrap">
            <span className="shift-planner-tag">SHIFT PLANNER</span>
            <h3 className="shift-planner-title">月次シフト一括登録</h3>
          </div>
          <button
            type="button"
            className="shift-planner-close-btn"
            onClick={onClose}
            aria-label="閉じる"
          >
            ✕
          </button>
        </div>

        {/* Month Switcher */}
        <div className="shift-planner-month-bar">
          <button
            type="button"
            className="shift-planner-month-btn"
            onClick={() => setTargetMonth((m) => shiftYearMonthLocal(m, -1))}
            title="前月"
          >
            ◀
          </button>
          <div className="shift-planner-month-label">
            <span>{formatYearMonthJP(targetMonth)}</span>
            <span className="shift-planner-count-pill">
              {assignedCount} / {monthDates.length} DAYS
            </span>
          </div>
          <button
            type="button"
            className="shift-planner-month-btn"
            onClick={() => setTargetMonth((m) => shiftYearMonthLocal(m, 1))}
            title="翌月"
          >
            ▶
          </button>
        </div>

        {/* Step Tabs */}
        <div className="shift-planner-steps">
          <button
            type="button"
            className={`shift-planner-step-tab ${step === 1 ? 'active' : ''}`}
            onClick={() => setStep(1)}
          >
            STEP 1: シフト入力
          </button>
          <button
            type="button"
            className={`shift-planner-step-tab ${step === 2 ? 'active' : ''}`}
            onClick={handleGoToStep2}
          >
            STEP 2: サイクル行調整
          </button>
        </div>

        {/* Body */}
        <div className="shift-planner-body">
          {step === 1 ? (
            <>
              <div className="shift-planner-controls-row">
                <span className="shift-planner-hint">
                  日付を選んで下のスタンプをタップ
                </span>
                <label className="shift-planner-auto-toggle">
                  <input
                    type="checkbox"
                    checked={autoAdvance}
                    onChange={(e) => setAutoAdvance(e.target.checked)}
                  />
                  <span>自動送り</span>
                </label>
              </div>

              {/* Calendar Grid */}
              <div className="shift-planner-weekdays">
                {WEEKDAY_LABELS.map((w, idx) => (
                  <div
                    key={w}
                    className={`shift-planner-weekday ${idx === 0 ? 'is-sun' : idx === 6 ? 'is-sat' : ''}`}
                  >
                    {w}
                  </div>
                ))}
              </div>

              <div className="shift-planner-calendar-grid">
                {Array.from({ length: firstWeekdayOffset }).map((_, i) => (
                  <div key={`empty-${i}`} className="shift-planner-day-spacer" />
                ))}
                {monthDates.map((dateStr) => {
                  const dayNum = parseInt(dateStr.split('-')[2], 10);
                  const shift = draftShifts[dateStr];
                  const isSelected = dateStr === selectedDate;
                  const hasCardEntity = Boolean(existingCards[dateStr]);
                  const shiftClass = shift ? `shift-${getShiftCssSuffix(shift)}` : '';

                  return (
                    <button
                      key={dateStr}
                      type="button"
                      className={`shift-planner-day-cell ${shiftClass} ${isSelected ? 'is-selected' : ''} ${shift ? 'has-shift' : ''}`}
                      onClick={() => setSelectedDate(dateStr)}
                    >
                      <span className="shift-planner-day-num">{dayNum}</span>
                      <span className="shift-planner-day-shift">{shift || '·'}</span>
                      {hasCardEntity && <span className="shift-planner-card-dot" title="カード作成済み" />}
                    </button>
                  );
                })}
              </div>

              {/* Stamp Bar */}
              <div className="shift-planner-stamp-bar">
                {VALID_SHIFTS.map((shift) => (
                  <button
                    key={shift}
                    type="button"
                    className={`shift-planner-stamp-btn shift-btn-${getShiftCssSuffix(shift)}`}
                    onClick={() => handleStamp(shift)}
                  >
                    {shift}
                  </button>
                ))}
                <button
                  type="button"
                  className="shift-planner-stamp-btn is-clear"
                  onClick={() => handleStamp(null)}
                  title="選択日のシフトをクリア"
                >
                  クリア
                </button>
              </div>
            </>
          ) : (
            <div className="shift-planner-step2">
              <div className="shift-planner-step2-toolbar">
                <span className="shift-planner-hint">
                  ✂ で行を分割 / 🔗 で前の行と結合
                </span>
                <button
                  type="button"
                  className="shift-planner-autogroup-btn"
                  onClick={handleAutoGroup}
                  disabled={assignedCount === 0}
                >
                  ⚡ 自動区切り
                </button>
              </div>

              {prevMonthLastScheduled && draftShifts[monthDates[0]] && (
                <label className="shift-planner-prev-attach-box">
                  <input
                    type="checkbox"
                    checked={attachToPrevMonth}
                    onChange={(e) => handleToggleAttachPrev(e.target.checked)}
                  />
                  <span>
                    🔗 前月末（{prevMonthLastScheduled.date.slice(5).replace('-', '/')} [{prevMonthLastScheduled.shift}]）の最終サイクルに1日〜を結合
                  </span>
                </label>
              )}

              {groupedBlocks.length === 0 ? (
                <div className="shift-planner-empty-step2">
                  STEP 1 でシフトを入力してください。
                </div>
              ) : (
                <div className="shift-planner-blocks-list">
                  {groupedBlocks.map((block, bIdx) => {
                    const prevBlock = bIdx > 0 ? groupedBlocks[bIdx - 1] : null;
                    const isAttachedPrev = Boolean(
                      bIdx === 0 &&
                      prevMonthLastScheduled &&
                      block.blockId === prevMonthLastScheduled.blockId
                    );

                    return (
                      <React.Fragment key={block.blockId}>
                        {prevBlock && (
                          <div className="shift-planner-merge-divider">
                            <button
                              type="button"
                              className="shift-planner-merge-btn"
                              onClick={() => handleMergeWithPrev(prevBlock.blockId, block.blockId)}
                            >
                              🔗 前の行と結合
                            </button>
                          </div>
                        )}

                        <div className={`shift-planner-block-card ${isAttachedPrev ? 'is-attached-prev' : ''}`}>
                          <div className="shift-planner-block-header">
                            <span className="shift-planner-block-title">
                              CYCLE {bIdx + 1}（{block.days.length}日間）
                            </span>
                            {isAttachedPrev && (
                              <span className="shift-planner-attached-badge">前月結合中</span>
                            )}
                          </div>

                          <div className="shift-planner-block-row">
                            {block.days.map((d, dIdx) => {
                              const dayNum = parseInt(d.date.split('-')[2], 10);
                              const shiftClass = `shift-${getShiftCssSuffix(d.shift)}`;
                              return (
                                <React.Fragment key={d.date}>
                                  {dIdx > 0 && (
                                    <button
                                      type="button"
                                      className="shift-planner-split-btn"
                                      onClick={() => handleSplitAt(d.date)}
                                      title={`${dayNum}日から新しいサイクル行に分割`}
                                    >
                                      ✂
                                    </button>
                                  )}
                                  <div className={`shift-planner-block-chip ${shiftClass}`}>
                                    <span className="chip-day">{dayNum}</span>
                                    <span className="chip-shift">{d.shift}</span>
                                  </div>
                                </React.Fragment>
                              );
                            })}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shift-planner-footer">
          <button type="button" className="shift-planner-cancel-btn" onClick={onClose}>
            キャンセル
          </button>
          {step === 1 ? (
            <button
              type="button"
              className="shift-planner-next-btn"
              onClick={handleGoToStep2}
            >
              次へ：サイクル行調整 ▶
            </button>
          ) : (
            <button
              type="button"
              className="shift-planner-save-btn"
              onClick={handleSavePlanner}
            >
              💾 この内容で保存
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

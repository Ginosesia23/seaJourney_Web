'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
} from 'react';
import {
  eachDayOfInterval,
  endOfYear,
  format,
  isSameDay,
  startOfDay,
  startOfYear,
} from 'date-fns';
import { ChevronDown, ChevronRight } from 'lucide-react';

import { useCalendarColorStyle } from '@/components/calendar-color-style-provider';
import {
  calendarStandbyIndicatorColor,
  calendarStateFill,
  calendarStateOutlineShadow,
  calendarStateSolid,
  calendarStateSwatch,
} from '@/lib/calendar-state-colors';
import type { DailyStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

/** Outer cell pitch; inner swatch is square (CELL_W - 2 === CELL_H - 4). */
const CELL_W = 24; // ~10% narrower than 26
const CELL_H = 28;
const NAME_W = 196;
/** Approximate row height including padding + border (used for vertical windowing). */
const ROW_H = CELL_H + 13;
const MONTH_HEADER_H = 36;
const DAY_HEADER_H = 24;
const HEADER_H = MONTH_HEADER_H + DAY_HEADER_H;
const DAY_OVERSCAN = 10;
const ROW_OVERSCAN = 4;
/** Auto-enable dense/virtual mode above this many body cells. */
const DENSE_CELL_THRESHOLD = 6_000;

/** Keeps sticky name column above scrolling day cells. */
const STICKY_NAME_SHADOW = '6px 0 14px -8px rgba(0, 0, 0, 0.45)';

function personInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

/** Same inset ring used for “today” — reused for hover. */
function dayCellOutline(
  state: DailyStatus | undefined,
  style?: Parameters<typeof calendarStateSolid>[1],
  appearance?: Parameters<typeof calendarStateSolid>[2],
): string {
  return `inset 0 0 0 1.5px ${
    state ? calendarStateSolid(state, style, appearance) : 'hsl(var(--primary))'
  }`;
}

/** Amber used for vessel vs personal log disagreements */
export const CREW_YEAR_MISMATCH_COLOR = '#d97706';

const CrewYearDayCellButton = forwardRef<
  HTMLButtonElement,
  {
    state: DailyStatus | undefined;
    isToday: boolean;
    selected: boolean;
    edge: boolean;
    /** MCA counted standby — purple bottom strip (same as calendar page) */
    isStandby?: boolean;
    /** Vessel log disagrees with this crew member’s personal log */
    isMismatch?: boolean;
    colorStyle?: Parameters<typeof calendarStateFill>[1];
    colorAppearance?: Parameters<typeof calendarStateFill>[2];
    onSelect: () => void;
  } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'type'>
>(function CrewYearDayCellButton(
  {
    state,
    isToday,
    selected,
    edge,
    isStandby = false,
    isMismatch = false,
    colorStyle,
    colorAppearance,
    onSelect,
    className,
    onMouseEnter,
    onMouseLeave,
    onFocus,
    onBlur,
    ...rest
  },
  ref,
) {
  const [hovered, setHovered] = useState(false);
  const showOutline = !edge && (isToday || hovered);
  const lightModeOutline =
    state && !edge
      ? calendarStateOutlineShadow(
          state,
          { today: isToday },
          colorStyle,
          colorAppearance,
        )
      : undefined;

  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      onClick={onSelect}
      onMouseEnter={(e) => {
        setHovered(true);
        onMouseEnter?.(e);
      }}
      onMouseLeave={(e) => {
        setHovered(false);
        onMouseLeave?.(e);
      }}
      onFocus={(e) => {
        setHovered(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setHovered(false);
        onBlur?.(e);
      }}
      style={{ width: CELL_W, minWidth: CELL_W }}
      className={cn(
        'relative z-0 flex shrink-0 items-center justify-center rounded-[4px]',
        (hovered || isToday) && 'z-20',
        selected && 'bg-sky-500/10',
        className,
      )}
    >
      <div
        style={{
          width: CELL_W - 2,
          height: CELL_H - 4,
          marginLeft: 1,
          marginRight: 1,
          borderRadius: 4,
          backgroundColor: state
            ? calendarStateFill(state, colorStyle, colorAppearance)
            : 'transparent',
          boxShadow: edge
            ? 'inset 0 0 0 1.5px hsl(199 89% 48%)'
            : showOutline
              ? dayCellOutline(state, colorStyle, colorAppearance)
              : lightModeOutline,
        }}
        className={cn(
          'pointer-events-none relative overflow-hidden',
          !state &&
            'border border-zinc-200/80 bg-zinc-50/80 dark:border-white/[0.08] dark:bg-white/[0.03]',
          selected && !edge && 'ring-1 ring-inset ring-sky-400/50',
        )}
      >
        {isMismatch ? (
          <span
            className="absolute left-0 right-0 top-0 h-[18%] min-h-[2px] rounded-t-[3px]"
            style={{ backgroundColor: CREW_YEAR_MISMATCH_COLOR }}
            aria-hidden
          />
        ) : null}
        {isStandby ? (
          <span
            className="absolute bottom-0 left-0 right-0 h-[22%] min-h-[2px] rounded-b-[3px]"
            style={{ backgroundColor: calendarStandbyIndicatorColor() }}
            aria-hidden
          />
        ) : null}
      </div>
    </button>
  );
});

/** Lightweight cell for fleet-scale grids — no per-cell React state or Radix tooltip. */
function DenseDayCell({
  state,
  isToday,
  selected,
  edge,
  isStandby = false,
  isMismatch = false,
  colorStyle,
  colorAppearance,
  title,
  onSelect,
}: {
  state: DailyStatus | undefined;
  isToday: boolean;
  selected: boolean;
  edge: boolean;
  isStandby?: boolean;
  isMismatch?: boolean;
  colorStyle?: Parameters<typeof calendarStateFill>[1];
  colorAppearance?: Parameters<typeof calendarStateFill>[2];
  title: string;
  onSelect: () => void;
}) {
  const lightModeOutline =
    state && !edge
      ? calendarStateOutlineShadow(
          state,
          { today: isToday },
          colorStyle,
          colorAppearance,
        )
      : undefined;

  return (
    <button
      type="button"
      title={title}
      onClick={onSelect}
      style={{ width: CELL_W, minWidth: CELL_W }}
      className={cn(
        'relative z-0 flex shrink-0 items-center justify-center rounded-[4px]',
        isToday && 'z-10',
        selected && 'bg-sky-500/10',
      )}
    >
      <div
        style={{
          width: CELL_W - 2,
          height: CELL_H - 4,
          marginLeft: 1,
          marginRight: 1,
          borderRadius: 4,
          backgroundColor: state
            ? calendarStateFill(state, colorStyle, colorAppearance)
            : 'transparent',
          boxShadow: edge
            ? 'inset 0 0 0 1.5px hsl(199 89% 48%)'
            : isToday
              ? dayCellOutline(state, colorStyle, colorAppearance)
              : lightModeOutline,
        }}
        className={cn(
          'pointer-events-none relative overflow-hidden',
          !state &&
            'border border-zinc-200/80 bg-zinc-50/80 dark:border-white/[0.08] dark:bg-white/[0.03]',
          selected && !edge && 'ring-1 ring-inset ring-sky-400/50',
        )}
      >
        {isMismatch ? (
          <span
            className="absolute left-0 right-0 top-0 h-[18%] min-h-[2px] rounded-t-[3px]"
            style={{ backgroundColor: CREW_YEAR_MISMATCH_COLOR }}
            aria-hidden
          />
        ) : null}
        {isStandby ? (
          <span
            className="absolute bottom-0 left-0 right-0 h-[22%] min-h-[2px] rounded-b-[3px]"
            style={{ backgroundColor: calendarStandbyIndicatorColor() }}
            aria-hidden
          />
        ) : null}
      </div>
    </button>
  );
}

export type CrewYearDayMismatch = {
  vessel: DailyStatus;
  personal: DailyStatus;
};

export type CrewYearRow = {
  /** Lookup key into statesByUser */
  userId: string;
  name: string;
  position: string | null;
  onboard?: boolean;
  /** Vessel comparison row vs crew member row */
  kind?: 'vessel' | 'crew';
  /**
   * When set on a vessel row, date-range selection highlights these row ids
   * (vessel + its crew) instead of every row in the grid.
   */
  rangeGroupIds?: string[];
  /** Fleet calendar: vessel name click can expand/collapse crew under this row. */
  collapsible?: boolean;
  /** When collapsible, whether crew rows are currently hidden. */
  collapsed?: boolean;
  /** Crew count shown in the vessel subtitle when collapsible. */
  crewCount?: number;
};

export type CrewYearDateRange = {
  from: string | null;
  to: string | null;
};

/** Who the selected range applies to */
export type CrewYearRangeScope =
  | { mode: 'all' }
  | { mode: 'crew'; userId: string; name: string }
  /** Highlight a known set of row ids (e.g. one vessel block in the fleet calendar). */
  | { mode: 'rows'; rowIds: string[]; name: string };

export type CrewYearDateSelectPayload = {
  dateKey: string;
  /** Vessel / day-header → all crew; crew row → that person only */
  scope: CrewYearRangeScope;
};

const STATE_LABELS: Record<DailyStatus, string> = {
  underway: 'Underway',
  'at-anchor': 'At anchor',
  'in-port': 'Moored',
  'in-yard': 'In yard',
  'on-leave': 'On leave',
};

type DayMeta = {
  key: string;
  date: Date;
  dayNum: number;
  isToday: boolean;
  isMonthStart: boolean;
  showNum: boolean;
  label: string;
};

function buildMonthGroups(
  days: DayMeta[],
): Array<{ label: string; count: number }> {
  const groups: Array<{ label: string; count: number }> = [];
  for (const day of days) {
    const label = format(day.date, 'MMM');
    if (groups.length === 0 || groups[groups.length - 1].label !== label) {
      groups.push({ label, count: 1 });
    } else {
      groups[groups.length - 1].count++;
    }
  }
  return groups;
}

function inSelectedRange(
  dateKey: string,
  range: CrewYearDateRange | null | undefined,
): boolean {
  if (!range?.from) return false;
  if (!range.to) return dateKey === range.from;
  const a = range.from <= range.to ? range.from : range.to;
  const b = range.from <= range.to ? range.to : range.from;
  return dateKey >= a && dateKey <= b;
}

function isRangeEdge(
  dateKey: string,
  range: CrewYearDateRange | null | undefined,
): boolean {
  if (!range?.from) return false;
  if (!range.to) return dateKey === range.from;
  return dateKey === range.from || dateKey === range.to;
}

function rowShowsRangeHighlight(
  row: CrewYearRow,
  scope: CrewYearRangeScope | null | undefined,
): boolean {
  if (!scope) return false;
  if (scope.mode === 'all') return true;
  if (scope.mode === 'rows') return scope.rowIds.includes(row.userId);
  return row.kind === 'crew' && row.userId === scope.userId;
}

function windowRange(
  scroll: number,
  viewport: number,
  itemSize: number,
  count: number,
  overscan: number,
): { start: number; end: number } {
  if (count <= 0 || itemSize <= 0) return { start: 0, end: 0 };
  const start = Math.max(0, Math.floor(scroll / itemSize) - overscan);
  const end = Math.min(
    count,
    Math.ceil((scroll + Math.max(viewport, itemSize)) / itemSize) + overscan,
  );
  return { start, end };
}

export function CrewYearCalendarGrid({
  year,
  rows,
  statesByUser,
  standbyByUser,
  mismatchesByUser,
  showMismatches = true,
  range,
  rangeScope = null,
  onDateSelect,
  onRowNameClick,
  recenterToken = 0,
  className,
  dense: denseProp,
  maxBodyHeight = 640,
}: {
  year: number;
  rows: CrewYearRow[];
  /** userId → dateKey (yyyy-MM-dd) → DailyStatus */
  statesByUser: Map<string, Map<string, DailyStatus>>;
  /** userId → counted MCA standby date keys */
  standbyByUser?: Map<string, Set<string>>;
  /** userId → dateKey → vessel vs personal disagreement */
  mismatchesByUser?: Map<string, Map<string, CrewYearDayMismatch>>;
  /** When false, mismatch accents/tooltips are hidden */
  showMismatches?: boolean;
  range?: CrewYearDateRange | null;
  /** Limits cell highlight to vessel-all or one crew row */
  rangeScope?: CrewYearRangeScope | null;
  /** Click a day to set start / end; scope comes from which row was clicked */
  onDateSelect?: (payload: CrewYearDateSelectPayload) => void;
  /** Fleet calendar: click a collapsible vessel name to expand/collapse crew. */
  onRowNameClick?: (row: CrewYearRow) => void;
  recenterToken?: number;
  className?: string;
  /**
   * Fleet-scale rendering: no Radix tooltips, CSS-light cells, row/day windowing.
   * Auto-enabled when the grid would exceed ~6k cells.
   */
  dense?: boolean;
  /** Max height of the scrollport when dense/virtualized (px). */
  maxBodyHeight?: number;
}) {
  const { style: calendarColorStyle, appearance: calendarAppearance } =
    useCalendarColorStyle();
  const today = useMemo(() => startOfDay(new Date()), []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState({ w: 900, h: maxBodyHeight });

  const days = useMemo((): DayMeta[] => {
    const start = startOfYear(new Date(year, 0, 1));
    const end = endOfYear(new Date(year, 0, 1));
    const yearIsCurrent = year === today.getFullYear();
    return eachDayOfInterval({ start, end }).map((date) => {
      const key = format(date, 'yyyy-MM-dd');
      const isToday = yearIsCurrent && isSameDay(date, today);
      const isMonthStart = date.getDate() === 1;
      const dayNum = date.getDate();
      return {
        key,
        date,
        dayNum,
        isToday,
        isMonthStart,
        showNum: isMonthStart || dayNum % 5 === 0 || isToday,
        label: format(date, 'EEE d MMM yyyy'),
      };
    });
  }, [year, today]);

  const monthGroups = useMemo(() => buildMonthGroups(days), [days]);

  const dense =
    denseProp ?? rows.length * days.length > DENSE_CELL_THRESHOLD;

  const crewIndexByRow = useMemo(() => {
    const indexes = new Array<number>(rows.length);
    let crewCount = 0;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].kind === 'vessel') {
        indexes[i] = -1;
      } else {
        indexes[i] = crewCount;
        crewCount += 1;
      }
    }
    return indexes;
  }, [rows]);

  const dayWindow = useMemo(() => {
    if (!dense) return { start: 0, end: days.length };
    const visibleW = Math.max(0, viewport.w - NAME_W);
    return windowRange(scrollLeft, visibleW, CELL_W, days.length, DAY_OVERSCAN);
  }, [dense, scrollLeft, viewport.w, days.length]);

  const rowWindow = useMemo(() => {
    if (!dense) return { start: 0, end: rows.length };
    // Rows sit below sticky headers in document flow; map scrollTop into row space.
    const bodyScroll = Math.max(0, scrollTop - HEADER_H);
    return windowRange(bodyScroll, viewport.h, ROW_H, rows.length, ROW_OVERSCAN);
  }, [dense, scrollTop, viewport.h, rows.length]);

  const syncViewport = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrollLeft(el.scrollLeft);
    setScrollTop(el.scrollTop);
    setViewport({
      w: el.clientWidth,
      h: el.clientHeight,
    });
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setScrollLeft(el.scrollLeft);
        setScrollTop(el.scrollTop);
      });
    };

    const ro = new ResizeObserver(() => {
      setViewport({ w: el.clientWidth, h: el.clientHeight });
    });

    el.addEventListener('scroll', onScroll, { passive: true });
    ro.observe(el);
    syncViewport();

    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [syncViewport, dense, rows.length]);

  // Only recenter on year change / explicit Today — not on range selection re-renders
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const run = () => {
      const node = scrollRef.current;
      if (!node) return;
      const todayIdx = days.findIndex((d) => d.isToday);
      if (todayIdx < 0 || year !== today.getFullYear()) {
        node.scrollLeft = 0;
        return;
      }
      const visibleW = Math.max(0, node.clientWidth - NAME_W);
      const desired = todayIdx * CELL_W + CELL_W / 2 - visibleW / 2;
      const maxScroll = Math.max(0, node.scrollWidth - node.clientWidth);
      node.scrollLeft = Math.max(0, Math.min(desired, maxScroll));
    };

    let id2 = 0;
    const id1 = requestAnimationFrame(() => {
      id2 = requestAnimationFrame(run);
    });
    return () => {
      cancelAnimationFrame(id1);
      if (id2) cancelAnimationFrame(id2);
    };
  }, [year, recenterToken, days, today]);

  const visibleDays = days.slice(dayWindow.start, dayWindow.end);
  const leftPad = dayWindow.start * CELL_W;
  const rightPad = (days.length - dayWindow.end) * CELL_W;
  const topPad = dense ? rowWindow.start * ROW_H : 0;
  const bottomPad = dense ? (rows.length - rowWindow.end) * ROW_H : 0;
  const visibleRows = dense ? rows.slice(rowWindow.start, rowWindow.end) : rows;

  const gridBody = (
    <div style={{ minWidth: `${NAME_W + days.length * CELL_W + 24}px` }}>
      {/* Month band */}
      <div
        className="sticky top-0 z-40 flex border-b border-border/70 bg-zinc-50 dark:border-white/10 dark:bg-[#10141b]"
        style={{ height: MONTH_HEADER_H }}
      >
        <div
          className="sticky left-0 z-50 flex shrink-0 items-end border-r border-border/70 bg-zinc-50 px-3 pb-2 pt-2.5 dark:border-white/10 dark:bg-[#10141b]"
          style={{ width: NAME_W, boxShadow: STICKY_NAME_SHADOW }}
        >
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500 dark:text-zinc-400">
              Crew
            </p>
            <p className="mt-0.5 truncate text-[11px] font-medium tabular-nums text-zinc-700 dark:text-zinc-200">
              {year}
            </p>
          </div>
        </div>
        <div className="flex">
          {monthGroups.map((g, i) => (
            <div
              key={`${g.label}-${i}`}
              style={{
                width: `${g.count * CELL_W}px`,
                minWidth: `${g.count * CELL_W}px`,
              }}
              className={cn(
                'shrink-0 truncate px-2 py-2 text-[11px] font-semibold tracking-wide text-zinc-800 dark:text-zinc-100',
                i > 0 && 'border-l border-border/40 dark:border-white/8',
              )}
            >
              {g.label}
            </div>
          ))}
        </div>
      </div>

      {/* Day numbers — also selectable */}
      <div
        className="sticky z-40 flex border-b border-border/60 bg-white dark:border-white/10 dark:bg-[#0c0f14]"
        style={{ top: MONTH_HEADER_H, height: DAY_HEADER_H }}
      >
        <div
          className="sticky left-0 z-50 flex shrink-0 items-center border-r border-border/70 bg-white px-3 dark:border-white/10 dark:bg-[#0c0f14]"
          style={{ width: NAME_W, boxShadow: STICKY_NAME_SHADOW }}
        >
          <span className="text-[9px] font-medium uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            Day
          </span>
        </div>
        <div className="flex">
          {days.map((day) => {
            const selected = inSelectedRange(day.key, range);
            const edge = isRangeEdge(day.key, range);
            const showNum = day.showNum || edge;
            return (
              <button
                key={day.key}
                type="button"
                onClick={() =>
                  onDateSelect?.({ dateKey: day.key, scope: { mode: 'all' } })
                }
                style={{ width: CELL_W, minWidth: CELL_W }}
                className={cn(
                  'relative flex h-6 shrink-0 items-center justify-center text-[8px] font-medium transition-colors',
                  day.isMonthStart && 'border-l border-border/40 dark:border-white/8',
                  selected && 'bg-sky-500/20',
                  edge && 'bg-sky-500/35 font-semibold text-sky-700 dark:text-sky-300',
                  day.isToday &&
                    !selected &&
                    'font-semibold text-primary after:absolute after:inset-x-1 after:bottom-0.5 after:h-[2px] after:rounded-full after:bg-primary',
                  !selected &&
                    !day.isToday &&
                    'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200',
                )}
                title={day.label}
              >
                {showNum ? day.dayNum : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Vessel + crew rows */}
      {rows.length === 0 ? (
        <div className="px-4 py-10 text-center text-sm text-muted-foreground">
          No active crew on this vessel.
        </div>
      ) : (
        <>
          {topPad > 0 ? <div style={{ height: topPad }} aria-hidden /> : null}
          {visibleRows.map((row, localIndex) => {
            const rowIndex = dense ? rowWindow.start + localIndex : localIndex;
            const userMap = statesByUser.get(row.userId);
            const standbyDates = standbyByUser?.get(row.userId);
            const rowMismatches = mismatchesByUser?.get(row.userId);
            const isVesselRow = row.kind === 'vessel';
            const rowKey = `${row.kind ?? 'crew'}-${row.userId}-${rowIndex}`;
            const highlightRow = rowShowsRangeHighlight(row, rangeScope);
            const crewIndex = crewIndexByRow[rowIndex] ?? 0;
            const zebra = !isVesselRow && crewIndex % 2 === 1;

            const selectScope: CrewYearRangeScope = isVesselRow
              ? row.rangeGroupIds?.length
                ? {
                    mode: 'rows',
                    rowIds: row.rangeGroupIds,
                    name: row.name,
                  }
                : { mode: 'all' }
              : { mode: 'crew', userId: row.userId, name: row.name };

            return (
              <div
                key={rowKey}
                className={cn(
                  'group/row flex border-b border-border/30 last:border-b-0 dark:border-white/[0.06]',
                  isVesselRow &&
                    'border-b border-border/60 bg-zinc-50/80 dark:border-white/10 dark:bg-white/[0.035]',
                  zebra && 'bg-zinc-50/60 dark:bg-white/[0.02]',
                )}
                style={dense ? { height: ROW_H } : undefined}
              >
                {(() => {
                  const nameClickable =
                    Boolean(onRowNameClick) &&
                    isVesselRow &&
                    Boolean(row.collapsible);
                  const crewCount = row.crewCount ?? 0;
                  const nameInner = (
                    <>
                      <span
                        className={cn(
                          'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold tracking-wide',
                          isVesselRow
                            ? 'bg-sky-500/15 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300'
                            : 'bg-zinc-100 text-zinc-500 dark:bg-white/[0.06] dark:text-zinc-400',
                        )}
                        aria-hidden
                      >
                        {isVesselRow ? 'V' : personInitials(row.name)}
                      </span>
                      <div className="min-w-0 flex-1 text-left">
                        <p className="truncate text-[12px] font-semibold leading-tight text-foreground">
                          {row.name}
                        </p>
                        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                          <p className="truncate text-[10px] leading-tight text-muted-foreground">
                            {nameClickable
                              ? row.collapsed
                                ? `${crewCount} crew · click to show`
                                : crewCount > 0
                                  ? `${crewCount} crew · click to hide`
                                  : row.position || 'Vessel log'
                              : row.position || (isVesselRow ? 'Vessel log' : 'Crew')}
                          </p>
                          {!isVesselRow && row.onboard ? (
                            <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-px text-[9px] font-semibold text-emerald-700 dark:text-emerald-400">
                              Onboard
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {nameClickable ? (
                        <span
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-zinc-400 dark:text-zinc-500"
                          aria-hidden
                        >
                          {row.collapsed ? (
                            <ChevronRight className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </span>
                      ) : null}
                    </>
                  );

                  const nameClass = cn(
                    'sticky left-0 z-20 flex shrink-0 items-center gap-2.5 border-r border-border/70 px-2.5 dark:border-white/10',
                    isVesselRow
                      ? 'bg-zinc-50 dark:bg-[#12161e]'
                      : zebra
                        ? 'bg-zinc-50/90 dark:bg-[#0e1218]'
                        : 'bg-white dark:bg-[#0c0f14]',
                    'group-hover/row:bg-zinc-100 dark:group-hover/row:bg-[#141922]',
                    nameClickable &&
                      'cursor-pointer hover:bg-zinc-100 dark:hover:bg-[#141922]',
                  );
                  const nameStyle = {
                    width: NAME_W,
                    minHeight: dense ? ROW_H : CELL_H + 12,
                    boxShadow: STICKY_NAME_SHADOW,
                  } as const;

                  if (nameClickable) {
                    return (
                      <button
                        type="button"
                        className={nameClass}
                        style={nameStyle}
                        aria-expanded={!row.collapsed}
                        title={
                          row.collapsed
                            ? `Show crew for ${row.name}`
                            : `Hide crew for ${row.name}`
                        }
                        onClick={() => onRowNameClick?.(row)}
                      >
                        {nameInner}
                      </button>
                    );
                  }

                  return (
                    <div className={nameClass} style={nameStyle}>
                      {nameInner}
                    </div>
                  );
                })()}
                <div className="flex items-center py-1.5">
                  {leftPad > 0 ? <div style={{ width: leftPad }} aria-hidden /> : null}
                  {visibleDays.map((day) => {
                    const state = userMap?.get(day.key);
                    const selected =
                      highlightRow && inSelectedRange(day.key, range);
                    const edge = highlightRow && isRangeEdge(day.key, range);
                    const isStandby = Boolean(standbyDates?.has(day.key));
                    const mismatch =
                      showMismatches && !isVesselRow
                        ? rowMismatches?.get(day.key)
                        : undefined;
                    const isMismatch = Boolean(mismatch);

                    if (dense) {
                      const title = [
                        row.name,
                        day.label,
                        state
                          ? `${isVesselRow ? 'Vessel · ' : ''}${STATE_LABELS[state]}`
                          : isVesselRow
                            ? 'No vessel log'
                            : 'No state logged',
                        mismatch
                          ? `Mismatch · vessel ${STATE_LABELS[mismatch.vessel]} / personal ${STATE_LABELS[mismatch.personal]}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join('\n');

                      return (
                        <DenseDayCell
                          key={day.key}
                          state={state}
                          isToday={day.isToday}
                          selected={selected}
                          edge={edge}
                          isStandby={isStandby}
                          isMismatch={isMismatch}
                          colorStyle={calendarColorStyle}
                          colorAppearance={calendarAppearance}
                          title={title}
                          onSelect={() =>
                            onDateSelect?.({ dateKey: day.key, scope: selectScope })
                          }
                        />
                      );
                    }

                    const swatch = state
                      ? calendarStateSwatch(
                          state,
                          calendarColorStyle,
                          calendarAppearance,
                        )
                      : null;

                    return (
                      <Tooltip key={day.key}>
                        <TooltipTrigger asChild>
                          <CrewYearDayCellButton
                            state={state}
                            isToday={day.isToday}
                            selected={selected}
                            edge={edge}
                            isStandby={isStandby}
                            isMismatch={isMismatch}
                            colorStyle={calendarColorStyle}
                            colorAppearance={calendarAppearance}
                            onSelect={() =>
                              onDateSelect?.({
                                dateKey: day.key,
                                scope: selectScope,
                              })
                            }
                          />
                        </TooltipTrigger>
                        <TooltipContent side="top" className="text-xs">
                          <p className="font-semibold">{row.name}</p>
                          <p>{day.label}</p>
                          <p
                            className="mt-0.5 font-medium"
                            style={{
                              color: swatch?.accent ?? undefined,
                            }}
                          >
                            {state
                              ? `${isVesselRow ? 'Vessel · ' : ''}${STATE_LABELS[state]}`
                              : isVesselRow
                                ? 'No vessel log'
                                : 'No state logged'}
                          </p>
                          {mismatch ? (
                            <div className="mt-1 space-y-0.5 border-t border-border/50 pt-1">
                              <p
                                className="font-medium"
                                style={{ color: CREW_YEAR_MISMATCH_COLOR }}
                              >
                                Log mismatch
                              </p>
                              <p className="text-muted-foreground">
                                Vessel · {STATE_LABELS[mismatch.vessel]}
                              </p>
                              <p className="text-muted-foreground">
                                Personal · {STATE_LABELS[mismatch.personal]}
                              </p>
                            </div>
                          ) : null}
                          {isStandby ? (
                            <p
                              className="mt-0.5 font-medium"
                              style={{ color: calendarStandbyIndicatorColor() }}
                            >
                              Counted standby
                            </p>
                          ) : null}
                          {onDateSelect ? (
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              {isVesselRow
                                ? 'Click for range · totals for all crew'
                                : 'Click for range · totals for this person'}
                            </p>
                          ) : null}
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                  {rightPad > 0 ? <div style={{ width: rightPad }} aria-hidden /> : null}
                </div>
              </div>
            );
          })}
          {bottomPad > 0 ? <div style={{ height: bottomPad }} aria-hidden /> : null}
        </>
      )}
    </div>
  );

  const scrollport = (
    <div
      ref={scrollRef}
      className={cn(
        'scrollbar-hide max-w-full min-w-0 overflow-auto rounded-[14px] border border-border/70 bg-card shadow-sm dark:border-white/10 dark:bg-[#0c0f14]',
        className,
      )}
      style={
        dense
          ? { maxHeight: Math.max(HEADER_H + ROW_H * 8, maxBodyHeight) }
          : undefined
      }
    >
      {gridBody}
    </div>
  );

  if (dense) return scrollport;

  return (
    <TooltipProvider delayDuration={150}>{scrollport}</TooltipProvider>
  );
}

export function buildCrewYearStateMaps(
  logs: Array<{ userId: string; date: string; state: DailyStatus }>,
  year: number,
): Map<string, Map<string, DailyStatus>> {
  const prefix = `${year}-`;
  const byUser = new Map<string, Map<string, DailyStatus>>();
  for (const log of logs) {
    if (!log.date?.startsWith(prefix)) continue;
    let m = byUser.get(log.userId);
    if (!m) {
      m = new Map();
      byUser.set(log.userId, m);
    }
    m.set(log.date, log.state);
  }
  return byUser;
}

export type RangeStateCounts = Record<DailyStatus, number> & { logged: number };

export function countStatesInDateRange(
  stateByDate: Map<string, DailyStatus> | undefined,
  from: string,
  to: string,
): RangeStateCounts {
  const a = from <= to ? from : to;
  const b = from <= to ? to : from;
  const counts: RangeStateCounts = {
    underway: 0,
    'at-anchor': 0,
    'in-port': 0,
    'in-yard': 0,
    'on-leave': 0,
    logged: 0,
  };
  if (!stateByDate) return counts;
  stateByDate.forEach((state, date) => {
    if (date < a || date > b) return;
    counts[state] = (counts[state] || 0) + 1;
    counts.logged += 1;
  });
  return counts;
}

/** Inclusive day span between two yyyy-MM-dd keys. */
export function inclusiveDaySpan(from: string, to: string): number {
  const a = from <= to ? from : to;
  const b = from <= to ? to : from;
  const start = startOfDay(new Date(`${a}T00:00:00`));
  const end = startOfDay(new Date(`${b}T00:00:00`));
  return Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

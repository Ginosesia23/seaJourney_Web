'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { addDays, format, parseISO, startOfDay } from 'date-fns';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Ship,
  Users,
  X,
} from 'lucide-react';

import { CalendarPageHeader } from '@/components/dashboard/calendar-page-ui';
import {
  buildCrewYearStateMaps,
  countStatesInDateRange,
  CREW_YEAR_MISMATCH_COLOR,
  CrewYearCalendarGrid,
  inclusiveDaySpan,
  type CrewYearDateRange,
  type CrewYearDateSelectPayload,
  type CrewYearDayMismatch,
  type CrewYearRangeScope,
  type CrewYearRow,
} from '@/components/dashboard/crew-year-calendar-grid';
import { useCalendarColorStyle } from '@/components/calendar-color-style-provider';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import {
  calendarDayCellStyle,
  calendarStandbyIndicatorColor,
  calendarStateSolid,
} from '@/lib/calendar-state-colors';
import { exportCrewCalendarRangeCsv } from '@/lib/crew-calendar-export';
import { isOfficerPosition } from '@/lib/maritime-positions';
import { calculateStandbyDays } from '@/lib/standby-calculation';
import type { DailyStatus, PassageLog, StateLog, UserProfile } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useSupabase, useUser } from '@/supabase';
import { useDoc } from '@/supabase/database';
import {
  getPassageLogsByVessel,
  normalizeStateLogDate,
} from '@/supabase/database/queries';

const STATE_LABELS: Record<DailyStatus, string> = {
  underway: 'Underway',
  'at-anchor': 'At anchor',
  'in-port': 'Moored',
  'in-yard': 'In yard',
  'on-leave': 'On leave',
};

type LogSource = 'vessel' | 'crew';

type CrewCalendarLog = {
  userId: string;
  date: string;
  state: DailyStatus;
  isPartOfActivePassage?: boolean;
};

const RANGE_STATE_COLS: Array<{ state: DailyStatus; label: string }> = [
  { state: 'underway', label: 'Underway' },
  { state: 'at-anchor', label: 'Anchor' },
  { state: 'in-port', label: 'Moored' },
  { state: 'in-yard', label: 'Yard' },
  { state: 'on-leave', label: 'Leave' },
];

function fmtRangeDay(iso: string) {
  try {
    return format(parseISO(iso), 'd MMM yyyy');
  } catch {
    return iso;
  }
}

type StandbyVoyageContribution = {
  voyageStart: string;
  voyageEnd: string;
  voyageDays: number;
  standbyDates: string[];
};

type StandbyDetail = {
  dates: Set<string>;
  contributions: StandbyVoyageContribution[];
};

type RangePassageItem = {
  id: string;
  routeLabel: string;
  whenLabel: string;
  metaLabel?: string;
};

function passageDateSpan(p: PassageLog): { start: string; end: string } | null {
  try {
    const start = format(startOfDay(new Date(p.start_time)), 'yyyy-MM-dd');
    const end = format(startOfDay(new Date(p.end_time)), 'yyyy-MM-dd');
    if (!start || !end || end < start) return null;
    return { start, end };
  } catch {
    return null;
  }
}

function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart <= bEnd && aEnd >= bStart;
}

function formatPassageItem(p: PassageLog): RangePassageItem {
  const from = p.departure_port?.trim();
  const to = p.arrival_port?.trim();
  const routeLabel =
    from || to ? `${from || 'Unknown'} → ${to || 'Unknown'}` : 'Route not recorded';
  const startDate = new Date(p.start_time);
  const endDate = new Date(p.end_time);
  const whenLabel = `${format(startDate, 'd MMM yyyy')} – ${format(endDate, 'd MMM yyyy')}`;
  const bits: string[] = [];
  if (p.distance_nm != null) bits.push(`${Math.round(p.distance_nm)} nm`);
  if (p.passage_type) bits.push(p.passage_type.replace(/_/g, ' '));
  return {
    id: p.id,
    routeLabel,
    whenLabel,
    metaLabel: bits.length ? bits.join(' · ') : undefined,
  };
}

function syntheticPassageItem(
  id: string,
  start: string,
  end: string,
  days: number,
  kind: 'voyage' | 'underway',
): RangePassageItem {
  return {
    id,
    routeLabel: kind === 'voyage' ? 'Preceding voyage' : 'Underway stretch',
    whenLabel: `${fmtRangeDay(start)} – ${fmtRangeDay(end)}`,
    metaLabel: `${days} day${days === 1 ? '' : 's'}`,
  };
}

function passagesOverlappingSpan(
  passages: PassageLog[],
  start: string,
  end: string,
): PassageLog[] {
  return passages.filter((p) => {
    const span = passageDateSpan(p);
    if (!span) return false;
    return rangesOverlap(span.start, span.end, start, end);
  });
}

function uniquePassageItems(items: RangePassageItem[]): RangePassageItem[] {
  const seen = new Set<string>();
  const out: RangePassageItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** Same counted-standby walk as /dashboard/calendar, plus preceding voyages. */
function countedStandbyDetailFromLogs(
  logs: StateLog[],
  atAnchorAsSeaService: boolean,
): StandbyDetail {
  if (logs.length === 0) return { dates: new Set(), contributions: [] };
  const partOfActivePassageDates = new Set<string>();
  for (const log of logs) {
    if (log.isPartOfActivePassage) partOfActivePassageDates.add(log.date);
  }
  const { standbyPeriods } = calculateStandbyDays(
    logs,
    undefined,
    partOfActivePassageDates,
    { atAnchorAsSeaService },
  );
  const stateMap = new Map(logs.map((l) => [l.date, l.state]));
  const dates = new Set<string>();
  const contributions: StandbyVoyageContribution[] = [];

  for (const period of standbyPeriods) {
    const startDate =
      period.startDate instanceof Date
        ? period.startDate
        : new Date(period.startDate);
    const periodEndDate =
      period.endDate instanceof Date ? period.endDate : new Date(period.endDate);
    const voyageStart = format(
      period.precedingVoyageStartDate instanceof Date
        ? period.precedingVoyageStartDate
        : new Date(period.precedingVoyageStartDate),
      'yyyy-MM-dd',
    );
    const voyageEnd = format(
      period.precedingVoyageEndDate instanceof Date
        ? period.precedingVoyageEndDate
        : new Date(period.precedingVoyageEndDate),
      'yyyy-MM-dd',
    );
    const standbyDates: string[] = [];
    let currentDate = startDate;
    let counted = 0;
    while (currentDate <= periodEndDate && counted < period.countedDays) {
      const dateStr = format(currentDate, 'yyyy-MM-dd');
      const loggedState = stateMap.get(dateStr);
      if (atAnchorAsSeaService && loggedState === 'at-anchor') {
        currentDate = addDays(currentDate, 1);
        continue;
      }
      if (!partOfActivePassageDates.has(dateStr)) {
        dates.add(dateStr);
        standbyDates.push(dateStr);
        counted += 1;
      }
      currentDate = addDays(currentDate, 1);
    }
    if (standbyDates.length > 0) {
      contributions.push({
        voyageStart,
        voyageEnd,
        voyageDays: Math.max(
          1,
          Math.round(
            (parseISO(voyageEnd).getTime() - parseISO(voyageStart).getTime()) /
              86_400_000,
          ) + 1,
        ),
        standbyDates,
      });
    }
  }
  return { dates, contributions };
}

function underwayPassagesInRange(
  stateMap: Map<string, DailyStatus> | undefined,
  from: string,
  to: string,
  passages: PassageLog[],
): RangePassageItem[] {
  if (!stateMap?.size) return [];
  const underwayDates: string[] = [];
  for (const [date, state] of stateMap) {
    if (date >= from && date <= to && state === 'underway') {
      underwayDates.push(date);
    }
  }
  underwayDates.sort();
  if (underwayDates.length === 0) return [];

  const fromLogs = passagesOverlappingSpan(
    passages,
    underwayDates[0],
    underwayDates[underwayDates.length - 1],
  ).filter((p) => {
    const span = passageDateSpan(p);
    if (!span) return false;
    return underwayDates.some((d) => d >= span.start && d <= span.end);
  });

  if (fromLogs.length > 0) {
    return uniquePassageItems(fromLogs.map(formatPassageItem));
  }

  // Fall back to consecutive underway stretches when no passage_logs match.
  const items: RangePassageItem[] = [];
  let stretchStart = underwayDates[0];
  let prev = underwayDates[0];
  for (let i = 1; i <= underwayDates.length; i++) {
    const cur = underwayDates[i];
    const broken = !cur || cur !== format(addDays(parseISO(prev), 1), 'yyyy-MM-dd');
    if (broken) {
      const days =
        Math.round(
          (parseISO(prev).getTime() - parseISO(stretchStart).getTime()) /
            86_400_000,
        ) + 1;
      items.push(
        syntheticPassageItem(
          `uw-${stretchStart}-${prev}`,
          stretchStart,
          prev,
          days,
          'underway',
        ),
      );
      if (cur) stretchStart = cur;
    }
    if (cur) prev = cur;
  }
  return items;
}

function standbyPassagesInRange(
  contributions: StandbyVoyageContribution[],
  from: string,
  to: string,
  passages: PassageLog[],
): RangePassageItem[] {
  const items: RangePassageItem[] = [];
  for (const c of contributions) {
    const inRange = c.standbyDates.filter((d) => d >= from && d <= to);
    if (inRange.length === 0) continue;
    const matched = passagesOverlappingSpan(passages, c.voyageStart, c.voyageEnd);
    if (matched.length > 0) {
      for (const p of matched) {
        const item = formatPassageItem(p);
        items.push({
          ...item,
          metaLabel: [item.metaLabel, `${inRange.length} standby day${inRange.length === 1 ? '' : 's'} in range`]
            .filter(Boolean)
            .join(' · '),
        });
      }
    } else {
      items.push({
        ...syntheticPassageItem(
          `sb-${c.voyageStart}-${c.voyageEnd}`,
          c.voyageStart,
          c.voyageEnd,
          c.voyageDays,
          'voyage',
        ),
        metaLabel: `${c.voyageDays} voyage day${c.voyageDays === 1 ? '' : 's'} · ${inRange.length} standby day${inRange.length === 1 ? '' : 's'} in range`,
      });
    }
  }
  return uniquePassageItems(items);
}

function RangeCountPassages({
  count,
  label,
  passages,
  dotColor,
}: {
  count: number;
  label: string;
  passages: RangePassageItem[];
  dotColor?: string;
}) {
  const canOpen = count > 0 && passages.length > 0;
  const inner = (
    <span className="inline-flex items-center gap-1.5">
      {dotColor ? (
        <span
          className="h-2 w-2 rounded-sm"
          style={{ backgroundColor: dotColor }}
          aria-hidden
        />
      ) : null}
      <span className="tabular-nums">{count}</span>
      {canOpen ? (
        <ChevronDown className="h-3 w-3 text-muted-foreground/70" aria-hidden />
      ) : null}
    </span>
  );

  if (!canOpen) {
    return <span className="text-muted-foreground">{inner}</span>;
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex items-center rounded-md px-1.5 py-0.5 -mx-1.5',
            'text-muted-foreground transition-colors',
            'hover:bg-muted hover:text-foreground',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          )}
          aria-label={`${label}: ${count}. Show ${passages.length} passage${passages.length === 1 ? '' : 's'}`}
        >
          {inner}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="border-b border-border/60 px-3 py-2">
          <p className="text-xs font-semibold text-foreground">{label}</p>
          <p className="text-[11px] text-muted-foreground">
            {passages.length} passage{passages.length === 1 ? '' : 's'}
          </p>
        </div>
        <ul className="max-h-64 overflow-y-auto py-1">
          {passages.map((p) => (
            <li
              key={p.id}
              className="border-b border-border/40 px-3 py-2 last:border-b-0"
            >
              <div className="flex items-start gap-2">
                <Ship className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-sm font-medium text-foreground">
                    {p.routeLabel}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{p.whenLabel}</p>
                  {p.metaLabel ? (
                    <p className="text-[11px] capitalize text-muted-foreground">
                      {p.metaLabel}
                    </p>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

type RangeMismatchItem = {
  date: string;
  vessel: DailyStatus;
  personal: DailyStatus;
};

function RangeMismatchCount({
  items,
}: {
  items: RangeMismatchItem[];
}) {
  const count = items.length;
  const canOpen = count > 0;
  const inner = (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="h-2 w-2 rounded-sm"
        style={{ backgroundColor: CREW_YEAR_MISMATCH_COLOR }}
        aria-hidden
      />
      <span className="tabular-nums">{count}</span>
      {canOpen ? (
        <ChevronDown className="h-3 w-3 text-muted-foreground/70" aria-hidden />
      ) : null}
    </span>
  );

  if (!canOpen) {
    return <span className="text-muted-foreground">{inner}</span>;
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex items-center rounded-md px-1.5 py-0.5 -mx-1.5',
            'text-muted-foreground transition-colors',
            'hover:bg-muted hover:text-foreground',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          )}
          aria-label={`${count} mismatch${count === 1 ? '' : 'es'}. Show details`}
        >
          {inner}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="border-b border-border/60 px-3 py-2">
          <p className="text-xs font-semibold text-foreground">Log mismatches</p>
          <p className="text-[11px] text-muted-foreground">
            Vessel vs personal · {count} day{count === 1 ? '' : 's'}
          </p>
        </div>
        <ul className="max-h-64 overflow-y-auto py-1">
          {items.map((item) => (
            <li
              key={item.date}
              className="border-b border-border/40 px-3 py-2 last:border-b-0"
            >
              <p className="text-sm font-medium text-foreground">
                {fmtRangeDay(item.date)}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Vessel · {STATE_LABELS[item.vessel]}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Personal · {STATE_LABELS[item.personal]}
              </p>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

const LEGEND: Array<{ state: DailyStatus; label: string }> = [
  { state: 'underway', label: 'Underway' },
  { state: 'at-anchor', label: 'At anchor' },
  { state: 'in-port', label: 'Moored' },
  { state: 'in-yard', label: 'In yard' },
  { state: 'on-leave', label: 'On leave' },
];

function displayName(profile: {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
}) {
  const name = [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
  return name || profile.email || 'Crew member';
}

export default function CrewCalendarPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useUser();
  const { supabase } = useSupabase();
  useCalendarColorStyle();

  const { data: userProfileRaw, isLoading: profileLoading } = useDoc<UserProfile>(
    'users',
    user?.id,
  );

  const role = ((userProfileRaw as { role?: string } | null)?.role || '').toLowerCase();
  const isVessel = role === 'vessel';
  const activeVesselId =
    (userProfileRaw as { active_vessel_id?: string; activeVesselId?: string } | null)
      ?.active_vessel_id ||
    userProfileRaw?.activeVesselId ||
    null;

  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [logSource, setLogSource] = useState<LogSource>('crew');
  const [dateRange, setDateRange] = useState<CrewYearDateRange>({
    from: null,
    to: null,
  });
  const [rangeScope, setRangeScope] = useState<CrewYearRangeScope | null>(null);
  const [showMismatches, setShowMismatches] = useState(true);
  const [recenterToken, setRecenterToken] = useState(0);
  const [loading, setLoading] = useState(true);
  const [crewRows, setCrewRows] = useState<CrewYearRow[]>([]);
  const [allLogs, setAllLogs] = useState<CrewCalendarLog[]>([]);
  const [vesselPassages, setVesselPassages] = useState<PassageLog[]>([]);
  const [vesselName, setVesselName] = useState<string | null>(null);
  const [vesselManagerId, setVesselManagerId] = useState<string | null>(null);

  useEffect(() => {
    if (profileLoading || !userProfileRaw) return;
    if (!isVessel) router.replace('/dashboard');
  }, [profileLoading, userProfileRaw, isVessel, router]);

  const load = useCallback(async () => {
    if (!supabase || !activeVesselId || !isVessel) return;
    setLoading(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;

      const [vesselRes, assignmentsRes, logsRes, seatsRes, passages] = await Promise.all([
        supabase
          .from('vessels')
          .select('id, name, vessel_manager_id')
          .eq('id', activeVesselId)
          .maybeSingle(),
        supabase
          .from('vessel_assignments')
          .select('user_id, position, onboard, start_date, end_date, seat_billing_approved')
          .eq('vessel_id', activeVesselId)
          .is('end_date', null)
          .order('start_date', { ascending: false }),
        fetch(`/api/vessel-logs?vesselId=${encodeURIComponent(activeVesselId)}`, {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          cache: 'no-store',
        }),
        token
          ? fetch(`/api/vessel-seats?vesselId=${encodeURIComponent(activeVesselId)}`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
            })
          : Promise.resolve(null),
        getPassageLogsByVessel(supabase, activeVesselId).catch((err) => {
          console.warn('[crew-calendar] passages load failed', err);
          return [] as PassageLog[];
        }),
      ]);

      if (vesselRes.error) throw vesselRes.error;
      if (assignmentsRes.error) throw assignmentsRes.error;
      const vesselRow = vesselRes.data as {
        name?: string;
        vessel_manager_id?: string;
      } | null;
      setVesselName(vesselRow?.name ?? null);
      setVesselManagerId(vesselRow?.vessel_manager_id ?? user?.id ?? null);

      const assignments = assignmentsRes.data || [];
      const approvedUserIds = new Set<string>();
      if (seatsRes?.ok) {
        const seatBody = (await seatsRes.json().catch(() => ({}))) as {
          seats?: Array<{ userId?: string; billable?: boolean }>;
        };
        for (const seat of seatBody.seats || []) {
          if (seat.billable && seat.userId) approvedUserIds.add(seat.userId);
        }
      } else {
        for (const assignment of assignments as Array<{
          user_id: string;
          seat_billing_approved?: boolean | null;
        }>) {
          if (assignment.seat_billing_approved) approvedUserIds.add(assignment.user_id);
        }
      }
      const approvedAssignments = assignments.filter((a: { user_id: string }) =>
        approvedUserIds.has(a.user_id),
      );
      const userIds = [
        ...new Set(approvedAssignments.map((a: { user_id: string }) => a.user_id)),
      ];

      let profiles: Array<{
        id: string;
        first_name?: string | null;
        last_name?: string | null;
        email?: string | null;
        role?: string | null;
      }> = [];
      if (userIds.length > 0) {
        const { data, error } = await supabase
          .from('users')
          .select('id, first_name, last_name, email, role')
          .in('id', userIds);
        if (error) throw error;
        profiles = data || [];
      }
      const profileMap = new Map(profiles.map((p) => [p.id, p]));

      const nextRows: CrewYearRow[] = approvedAssignments
        .filter((a: { user_id: string }) => {
          const p = profileMap.get(a.user_id);
          return p && (p.role || '').toLowerCase() !== 'vessel';
        })
        .map((a: {
          user_id: string;
          position: string | null;
          onboard: boolean | null;
        }) => {
          const p = profileMap.get(a.user_id);
          return {
            userId: a.user_id,
            name: p ? displayName(p) : 'Crew member',
            position: a.position,
            onboard: Boolean(a.onboard),
          };
        })
        .filter(
          (row, i, arr) => arr.findIndex((r) => r.userId === row.userId) === i,
        )
        .sort((a, b) => a.name.localeCompare(b.name));

      if (!logsRes.ok) {
        const err = await logsRes.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error || 'Failed to load vessel logs');
      }
      const { logs } = (await logsRes.json()) as { logs: StateLog[] };
      const normalized = (logs || [])
        .map((l) => {
          const date = normalizeStateLogDate(l.date) ?? l.date;
          if (!date) return null;
          return {
            userId: l.userId,
            date,
            state: l.state as DailyStatus,
            isPartOfActivePassage: Boolean(l.isPartOfActivePassage),
          };
        })
        .filter(Boolean) as CrewCalendarLog[];

      const managerId = vesselRow?.vessel_manager_id ?? user?.id ?? null;
      setCrewRows(nextRows);
      setAllLogs(
        normalized.filter(
          (log) => log.userId === managerId || approvedUserIds.has(log.userId),
        ),
      );
      setVesselPassages(passages || []);
    } catch (err) {
      console.error('[crew-calendar]', err);
      toast({
        title: 'Could not load crew calendar',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
      setCrewRows([]);
      setAllLogs([]);
      setVesselPassages([]);
      setVesselManagerId(null);
    } finally {
      setLoading(false);
    }
  }, [supabase, activeVesselId, isVessel, toast, user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const logsByUser = useMemo(
    () => buildCrewYearStateMaps(allLogs, year),
    [allLogs, year],
  );

  const vesselStateMap = useMemo(() => {
    if (!vesselManagerId) return new Map<string, DailyStatus>();
    return logsByUser.get(vesselManagerId) ?? new Map<string, DailyStatus>();
  }, [logsByUser, vesselManagerId]);

  /** Always vessel row on top, then every approved crew member. */
  const displayRows = useMemo((): CrewYearRow[] => {
    const vesselRow: CrewYearRow | null = vesselManagerId
      ? {
          userId: vesselManagerId,
          name: vesselName || 'Vessel',
          position: 'Vessel log',
          kind: 'vessel',
        }
      : null;

    const crew = crewRows.map((row) => ({ ...row, kind: 'crew' as const }));
    return vesselRow ? [vesselRow, ...crew] : crew;
  }, [vesselManagerId, vesselName, crewRows]);

  /**
   * Crew logs: each crew row uses that member’s personal map; vessel row uses vessel map.
   * Vessel logs: crew rows are painted from the shared vessel map, but personal
   * on-leave days always overlay so leave periods stay visible on each crew.
   */
  const statesByUser = useMemo(() => {
    const next = new Map<string, Map<string, DailyStatus>>();
    if (vesselManagerId) {
      next.set(vesselManagerId, vesselStateMap);
    }
    for (const row of crewRows) {
      if (logSource === 'vessel') {
        const merged = new Map(vesselStateMap);
        const personal = logsByUser.get(row.userId);
        if (personal) {
          for (const [date, state] of personal) {
            if (state === 'on-leave') merged.set(date, 'on-leave');
          }
        }
        next.set(row.userId, merged);
      } else {
        next.set(row.userId, logsByUser.get(row.userId) ?? new Map());
      }
    }
    return next;
  }, [logSource, vesselManagerId, vesselStateMap, crewRows, logsByUser]);

  const loggedCount = useMemo(() => {
    if (logSource === 'vessel') return vesselStateMap.size;
    let n = 0;
    for (const row of crewRows) {
      n += logsByUser.get(row.userId)?.size ?? 0;
    }
    return n;
  }, [logSource, vesselStateMap, crewRows, logsByUser]);

  /** Passage flags keyed by log owner (vessel manager or crew member). */
  const passageByUser = useMemo(() => {
    const prefix = `${year}-`;
    const m = new Map<string, Set<string>>();
    for (const log of allLogs) {
      if (!log.isPartOfActivePassage || !log.date?.startsWith(prefix)) continue;
      let s = m.get(log.userId);
      if (!s) {
        s = new Set();
        m.set(log.userId, s);
      }
      s.add(log.date);
    }
    return m;
  }, [allLogs, year]);

  /**
   * MCA standby dates per row — same rules as /dashboard/calendar.
   * Vessel row (and vessel-log mode): at-anchor counts as sea service.
   * Crew personal logs: officers same; ratings can get post-voyage standby.
   */
  const standbyByUser = useMemo(() => {
    const out = new Map<string, StandbyDetail>();
    for (const row of displayRows) {
      const stateMap = statesByUser.get(row.userId);
      if (!stateMap?.size) {
        out.set(row.userId, { dates: new Set(), contributions: [] });
        continue;
      }
      const passageSourceId =
        row.kind === 'vessel' || logSource === 'vessel'
          ? (vesselManagerId ?? row.userId)
          : row.userId;
      const passageDates = passageByUser.get(passageSourceId) ?? new Set();
      const logs: StateLog[] = [];
      stateMap.forEach((state, date) => {
        logs.push({
          id: `${row.userId}-${date}`,
          userId: row.userId,
          vesselId: activeVesselId ?? '',
          date,
          state,
          isPartOfActivePassage: passageDates.has(date),
        });
      });
      const atAnchorAsSeaService =
        row.kind === 'vessel' || isOfficerPosition(row.position);
      out.set(row.userId, countedStandbyDetailFromLogs(logs, atAnchorAsSeaService));
    }
    return out;
  }, [
    displayRows,
    statesByUser,
    logSource,
    vesselManagerId,
    passageByUser,
    activeVesselId,
  ]);

  const standbyDatesByUser = useMemo(() => {
    const out = new Map<string, Set<string>>();
    for (const [userId, detail] of standbyByUser) {
      out.set(userId, detail.dates);
    }
    return out;
  }, [standbyByUser]);

  const passagesForRow = useCallback(
    (row: CrewYearRow): PassageLog[] => {
      if (row.kind === 'vessel' || logSource === 'vessel') {
        return vesselPassages;
      }
      return vesselPassages.filter((p) => p.crew_id === row.userId);
    },
    [vesselPassages, logSource],
  );

  /**
   * Days where both vessel and personal logs exist and disagree.
   * Gaps (missing on one side) are ignored.
   */
  const mismatchesByUser = useMemo(() => {
    const out = new Map<string, Map<string, CrewYearDayMismatch>>();
    const prefix = `${year}-`;
    for (const row of crewRows) {
      const personal = logsByUser.get(row.userId);
      if (!personal?.size || !vesselStateMap.size) {
        out.set(row.userId, new Map());
        continue;
      }
      const dayMap = new Map<string, CrewYearDayMismatch>();
      for (const [date, personalState] of personal) {
        if (!date.startsWith(prefix)) continue;
        // Leave is expected to differ from the vessel log — never flag as mismatch.
        if (personalState === 'on-leave') continue;
        const vesselState = vesselStateMap.get(date);
        if (!vesselState) continue;
        if (vesselState === personalState) continue;
        dayMap.set(date, { vessel: vesselState, personal: personalState });
      }
      out.set(row.userId, dayMap);
    }
    return out;
  }, [crewRows, logsByUser, vesselStateMap, year]);

  const mismatchYearCount = useMemo(() => {
    let n = 0;
    for (const dayMap of mismatchesByUser.values()) n += dayMap.size;
    return n;
  }, [mismatchesByUser]);

  const clearRange = useCallback(() => {
    setDateRange({ from: null, to: null });
    setRangeScope(null);
  }, []);

  // Clear range when year changes
  useEffect(() => {
    clearRange();
  }, [year, clearRange]);

  const handleDateSelect = useCallback(
    (payload: CrewYearDateSelectPayload) => {
      const { dateKey, scope } = payload;
      const startingFresh =
        !dateRange.from || Boolean(dateRange.from && dateRange.to);

      if (startingFresh) {
        setRangeScope(scope);
        setDateRange({ from: dateKey, to: null });
        return;
      }
      // Completing the range — keep scope from the start click
      if (dateRange.from === dateKey) {
        setDateRange({ from: dateKey, to: dateKey });
        return;
      }
      setDateRange({ from: dateRange.from, to: dateKey });
    },
    [dateRange],
  );

  const normalizedRange = useMemo(() => {
    if (!dateRange.from || !dateRange.to) return null;
    const from = dateRange.from <= dateRange.to ? dateRange.from : dateRange.to;
    const to = dateRange.from <= dateRange.to ? dateRange.to : dateRange.from;
    return { from, to };
  }, [dateRange]);

  const rangeSummaries = useMemo(() => {
    if (!normalizedRange || !rangeScope) return [];
    const rows =
      rangeScope.mode === 'all'
        ? displayRows
        : displayRows.filter(
            (r) => r.kind === 'crew' && r.userId === rangeScope.userId,
          );
    return rows.map((row) => {
      const stateMap = statesByUser.get(row.userId);
      const counts = countStatesInDateRange(
        stateMap,
        normalizedRange.from,
        normalizedRange.to,
      );
      // Yacht-style “at sea” = underway + at-anchor
      const atSeaDays = counts.underway + counts['at-anchor'];
      const standbyDetail = standbyByUser.get(row.userId);
      let standbyDays = 0;
      if (standbyDetail) {
        for (const d of standbyDetail.dates) {
          if (d >= normalizedRange.from && d <= normalizedRange.to) {
            standbyDays += 1;
          }
        }
      }
      const rowPassages = passagesForRow(row);
      const underwayPassages = underwayPassagesInRange(
        stateMap,
        normalizedRange.from,
        normalizedRange.to,
        rowPassages,
      );
      const standbyPassages = standbyPassagesInRange(
        standbyDetail?.contributions ?? [],
        normalizedRange.from,
        normalizedRange.to,
        rowPassages,
      );
      const mismatchItems: RangeMismatchItem[] = [];
      if (row.kind !== 'vessel') {
        const dayMap = mismatchesByUser.get(row.userId);
        if (dayMap) {
          for (const [date, m] of dayMap) {
            if (date >= normalizedRange.from && date <= normalizedRange.to) {
              mismatchItems.push({
                date,
                vessel: m.vessel,
                personal: m.personal,
              });
            }
          }
          mismatchItems.sort((a, b) => a.date.localeCompare(b.date));
        }
      }
      return {
        row,
        counts,
        atSeaDays,
        standbyDays,
        underwayPassages,
        standbyPassages,
        mismatchItems,
      };
    });
  }, [
    normalizedRange,
    rangeScope,
    displayRows,
    statesByUser,
    standbyByUser,
    passagesForRow,
    mismatchesByUser,
  ]);

  const handleExportRangeCsv = useCallback(() => {
    if (!normalizedRange || rangeSummaries.length === 0) return;
    exportCrewCalendarRangeCsv({
      vesselName: vesselName || 'Vessel',
      from: normalizedRange.from,
      to: normalizedRange.to,
      logSource,
      rows: rangeSummaries.map(
        ({
          row,
          counts,
          atSeaDays,
          standbyDays,
          underwayPassages,
          standbyPassages,
          mismatchItems,
        }) => ({
          name: row.name,
          role: row.position || (row.kind === 'vessel' ? 'Vessel log' : 'Crew'),
          atSea: atSeaDays,
          standby: standbyDays,
          underway: counts.underway,
          anchor: counts['at-anchor'],
          moored: counts['in-port'],
          yard: counts['in-yard'],
          leave: counts['on-leave'],
          logged: counts.logged,
          mismatches: mismatchItems.length,
          mismatchDetails: mismatchItems.map((m) => ({
            date: m.date,
            vesselState: STATE_LABELS[m.vessel],
            personalState: STATE_LABELS[m.personal],
          })),
          passages: [
            ...underwayPassages.map((p) => ({
              kind: 'underway' as const,
              routeLabel: p.routeLabel,
              whenLabel: p.whenLabel,
              metaLabel: p.metaLabel,
            })),
            ...standbyPassages.map((p) => ({
              kind: 'standby' as const,
              routeLabel: p.routeLabel,
              whenLabel: p.whenLabel,
              metaLabel: p.metaLabel,
            })),
          ],
        }),
      ),
    });
  }, [normalizedRange, rangeSummaries, vesselName, logSource]);

  if (profileLoading || (!userProfileRaw && user)) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (!isVessel) return null;

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-6">
      <CalendarPageHeader
        title="Crew calendar"
        description={
          logSource === 'vessel'
            ? 'Vessel log on top; crew rows use vessel states, with each member’s leave periods kept from their personal logs.'
            : 'Approved crew only. Vessel log on top for comparison, with each approved member’s personal states below.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border p-0.5">
              <button
                type="button"
                onClick={() => setLogSource('vessel')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  logSource === 'vessel'
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Ship className="h-3.5 w-3.5" />
                Vessel logs
              </button>
              <button
                type="button"
                onClick={() => setLogSource('crew')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  logSource === 'crew'
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Users className="h-3.5 w-3.5" />
                Crew logs
              </button>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8"
              onClick={() => setYear((y) => y - 1)}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="min-w-[3.5rem] text-center text-sm font-semibold tabular-nums">
              {year}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8"
              disabled={year >= currentYear}
              onClick={() => setYear((y) => Math.min(currentYear, y + 1))}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
            {year === currentYear ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => setRecenterToken((t) => t + 1)}
              >
                Today
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => {
                  setYear(currentYear);
                  setRecenterToken((t) => t + 1);
                }}
              >
                This year
              </Button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" />
            {crewRows.length} approved crew
          </span>
          <span>·</span>
          <span className="inline-flex items-center gap-1.5">
            <Ship className="h-3.5 w-3.5" />
            {logSource === 'vessel'
              ? 'Vessel states on crew · leave from personal logs'
              : 'Showing crew personal logs'}
          </span>
          <span>·</span>
          <span>
            {loggedCount} logged day{loggedCount === 1 ? '' : 's'} in {year}
          </span>
          {mismatchYearCount > 0 ? (
            <>
              <span>·</span>
              <span
                className="inline-flex items-center gap-1.5 font-medium"
                style={{ color: CREW_YEAR_MISMATCH_COLOR }}
              >
                {mismatchYearCount} mismatch{mismatchYearCount === 1 ? '' : 'es'}
              </span>
            </>
          ) : null}
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMismatches((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
              showMismatches
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                : 'border-border/60 text-muted-foreground hover:text-foreground',
            )}
            aria-pressed={showMismatches}
          >
            <span
              className="h-2 w-2 rounded-sm"
              style={{ backgroundColor: CREW_YEAR_MISMATCH_COLOR }}
              aria-hidden
            />
            {showMismatches ? 'Mismatches on' : 'Mismatches off'}
          </button>
          {LEGEND.map(({ state, label }) => (
            <span
              key={state}
              className="inline-flex items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 text-[11px] font-medium"
              style={calendarDayCellStyle(state)}
            >
              <span
                className="h-2 w-2 rounded-sm"
                style={{ backgroundColor: calendarStateSolid(state) }}
                aria-hidden
              />
              {label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 text-[11px] font-medium text-foreground">
            <span
              className="h-2 w-2 rounded-sm"
              style={{ backgroundColor: calendarStandbyIndicatorColor() }}
              aria-hidden
            />
            Standby
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border/60 px-2 py-1 text-[11px] text-muted-foreground">
            Empty = no log
          </span>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Click a start date, then an end date. Select on a crew row for that person only; select
        on the vessel row (or day headers) for all approved crew. Amber top bars mark days where the
        personal log disagrees with the vessel log. Crew waiting for approval stay off this calendar.
      </p>

      {loading && displayRows.length === 0 ? (
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <CrewYearCalendarGrid
          year={year}
          rows={displayRows}
          statesByUser={statesByUser}
          standbyByUser={standbyDatesByUser}
          mismatchesByUser={mismatchesByUser}
          showMismatches={showMismatches}
          range={dateRange}
          rangeScope={rangeScope}
          onDateSelect={handleDateSelect}
          recenterToken={recenterToken}
        />
      )}

      {dateRange.from && !dateRange.to ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-sm">
          <p>
            Start{' '}
            <span className="font-semibold">{fmtRangeDay(dateRange.from)}</span>
            {rangeScope?.mode === 'crew' ? (
              <>
                {' · '}
                <span className="font-semibold">{rangeScope.name}</span> only
              </>
            ) : (
              <> · all approved crew</>
            )}
            {' — '}click an end date
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8"
            onClick={clearRange}
          >
            <X className="mr-1 h-3.5 w-3.5" />
            Clear
          </Button>
        </div>
      ) : null}

      {normalizedRange && rangeScope ? (
        <div className="overflow-hidden rounded-[14px] border border-border/80 bg-card/40">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 bg-muted/30 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                {rangeScope.mode === 'crew'
                  ? `Sea time · ${rangeScope.name}`
                  : 'Sea time in range · all approved crew'}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {fmtRangeDay(normalizedRange.from)} → {fmtRangeDay(normalizedRange.to)}
                {' · '}
                {inclusiveDaySpan(normalizedRange.from, normalizedRange.to)} calendar day
                {inclusiveDaySpan(normalizedRange.from, normalizedRange.to) === 1 ? '' : 's'}
                {' · '}
                {logSource === 'vessel' ? 'using vessel states' : 'using crew personal logs'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                onClick={handleExportRangeCsv}
              >
                <Download className="mr-1 h-3.5 w-3.5" />
                Export CSV
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                onClick={clearRange}
              >
                <X className="mr-1 h-3.5 w-3.5" />
                Clear range
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-border/60 text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-3 py-2.5 font-medium">At sea</th>
                  <th className="px-3 py-2.5 font-medium">Standby</th>
                  <th className="px-3 py-2.5 font-medium">Mismatch</th>
                  {RANGE_STATE_COLS.map((c) => (
                    <th key={c.state} className="px-3 py-2.5 font-medium">
                      {c.label}
                    </th>
                  ))}
                  <th className="px-4 py-2.5 font-medium">Logged</th>
                </tr>
              </thead>
              <tbody>
                {rangeSummaries.map(
                  ({
                    row,
                    counts,
                    atSeaDays,
                    standbyDays,
                    underwayPassages,
                    standbyPassages,
                    mismatchItems,
                  }) => (
                  <tr
                    key={`${row.kind}-${row.userId}`}
                    className={cn(
                      'border-b border-border/40 last:border-b-0',
                      row.kind === 'vessel' && 'bg-muted/20',
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-foreground">{row.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {row.position || (row.kind === 'vessel' ? 'Vessel log' : 'Crew')}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 font-semibold tabular-nums text-foreground">
                      {atSeaDays}
                    </td>
                    <td className="px-3 py-2.5">
                      <RangeCountPassages
                        count={standbyDays}
                        label="Standby from passages"
                        passages={standbyPassages}
                        dotColor={calendarStandbyIndicatorColor()}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      {row.kind === 'vessel' ? (
                        <span className="tabular-nums text-muted-foreground">—</span>
                      ) : (
                        <RangeMismatchCount items={mismatchItems} />
                      )}
                    </td>
                    {RANGE_STATE_COLS.map((c) => (
                      <td
                        key={c.state}
                        className="px-3 py-2.5"
                      >
                        {c.state === 'underway' ? (
                          <RangeCountPassages
                            count={counts.underway}
                            label="Underway passages"
                            passages={underwayPassages}
                            dotColor={calendarStateSolid('underway')}
                          />
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                            <span
                              className="h-2 w-2 rounded-sm"
                              style={{ backgroundColor: calendarStateSolid(c.state) }}
                              aria-hidden
                            />
                            <span className="tabular-nums">{counts[c.state]}</span>
                          </span>
                        )}
                      </td>
                    ))}
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                      {counts.logged}
                    </td>
                  </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}

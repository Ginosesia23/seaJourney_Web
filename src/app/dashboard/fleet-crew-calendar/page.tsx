'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Ship,
  Users,
  X,
} from 'lucide-react';

import { useAdminGate } from '@/components/admin/ais-monitor/hooks';
import { CalendarPageHeader } from '@/components/dashboard/calendar-page-ui';
import {
  CREW_YEAR_MISMATCH_COLOR,
  CrewYearCalendarGrid,
  type CrewYearDateRange,
  type CrewYearDateSelectPayload,
  type CrewYearDayMismatch,
  type CrewYearRangeScope,
  type CrewYearRow,
} from '@/components/dashboard/crew-year-calendar-grid';
import { useCalendarColorStyle } from '@/components/calendar-color-style-provider';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import {
  calendarDayCellStyle,
  calendarStateSolid,
} from '@/lib/calendar-state-colors';
import type { DailyStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useSupabase } from '@/supabase';
import type {
  FleetCrewCalendarLog,
  FleetCrewCalendarVessel,
} from '@/app/api/admin/fleet-crew-calendar/route';

type LogSource = 'vessel' | 'crew';
/** Primary browse mode: filter by vessel name or by crew name. */
type BrowseMode = 'vessels' | 'crew';

const LEGEND: Array<{ state: DailyStatus; label: string }> = [
  { state: 'underway', label: 'Underway' },
  { state: 'at-anchor', label: 'At anchor' },
  { state: 'in-port', label: 'Moored' },
  { state: 'in-yard', label: 'In yard' },
  { state: 'on-leave', label: 'On leave' },
];

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const LETTER_KEYS = [...LETTERS, '#'] as const;

function vesselRowId(vesselId: string) {
  return `v:${vesselId}`;
}

function crewRowId(vesselId: string, userId: string) {
  return `c:${vesselId}:${userId}`;
}

/** First A–Z letter of a name; non-letters map to '#'. */
function nameLetter(name: string): string {
  const ch = name.trim().charAt(0).toUpperCase();
  if (ch >= 'A' && ch <= 'Z') return ch;
  return '#';
}

function nameMatchesLetter(name: string, letter: string): boolean {
  return nameLetter(name) === letter;
}

export default function FleetCrewCalendarPage() {
  const { toast } = useToast();
  const { supabase } = useSupabase();
  const { isAdmin, isChecking } = useAdminGate();
  useCalendarColorStyle();

  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [logSource, setLogSource] = useState<LogSource>('crew');
  const [showMismatches, setShowMismatches] = useState(true);
  const [recenterToken, setRecenterToken] = useState(0);
  const [loading, setLoading] = useState(true);
  const [vessels, setVessels] = useState<FleetCrewCalendarVessel[]>([]);
  const [logs, setLogs] = useState<FleetCrewCalendarLog[]>([]);
  const [browseMode, setBrowseMode] = useState<BrowseMode>('vessels');
  const [letter, setLetter] = useState<string>('A');
  /** Vessels mode starts collapsed; clicking a name adds/removes ids here. */
  const [expandedVesselIds, setExpandedVesselIds] = useState<Set<string>>(new Set());
  const [dateRange, setDateRange] = useState<CrewYearDateRange>({ from: null, to: null });
  const [rangeScope, setRangeScope] = useState<CrewYearRangeScope | null>(null);

  const load = useCallback(async () => {
    if (!supabase || !isAdmin) return;
    setLoading(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Not signed in');

      const params = new URLSearchParams({ year: String(year) });
      const res = await fetch(`/api/admin/fleet-crew-calendar?${params.toString()}`, {
        credentials: 'include',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error || 'Failed to load fleet calendar');
      }
      const body = (await res.json()) as {
        vessels: FleetCrewCalendarVessel[];
        logs: FleetCrewCalendarLog[];
      };
      setVessels(body.vessels || []);
      setLogs(body.logs || []);
    } catch (err) {
      console.error('[fleet-crew-calendar]', err);
      toast({
        title: 'Could not load fleet crew calendar',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
      setVessels([]);
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [supabase, isAdmin, year, toast]);

  useEffect(() => {
    if (isChecking || !isAdmin) return;
    void load();
  }, [isChecking, isAdmin, load]);

  /** Letters with data for the current browse mode only. */
  const lettersWithData = useMemo(() => {
    const set = new Set<string>();
    if (browseMode === 'vessels') {
      for (const v of vessels) set.add(nameLetter(v.name));
    } else {
      for (const v of vessels) {
        for (const c of v.crew) set.add(nameLetter(c.name));
      }
    }
    return set;
  }, [vessels, browseMode]);

  // Keep the selected letter valid for the active mode.
  useEffect(() => {
    if (vessels.length === 0) return;
    if (lettersWithData.has(letter)) return;
    const next =
      LETTERS.find((l) => lettersWithData.has(l)) ??
      (lettersWithData.has('#') ? '#' : 'A');
    setLetter(next);
  }, [vessels, lettersWithData, letter]);

  /**
   * Vessels mode: vessels whose name starts with the letter (full crew under each).
   * Crew mode: crew whose name starts with the letter (vessel kept as context).
   */
  const activeVessels = useMemo(() => {
    if (browseMode === 'vessels') {
      return vessels.filter((v) => nameMatchesLetter(v.name, letter));
    }
    return vessels
      .map((vessel) => {
        const matchingCrew = vessel.crew.filter((c) =>
          nameMatchesLetter(c.name, letter),
        );
        if (matchingCrew.length === 0) return null;
        return { ...vessel, crew: matchingCrew };
      })
      .filter(Boolean) as FleetCrewCalendarVessel[];
  }, [vessels, letter, browseMode]);

  const isCrewVisibleForVessel = useCallback(
    (vesselId: string) => {
      // Crew browse mode always shows the matching crew rows.
      if (browseMode === 'crew') return true;
      return expandedVesselIds.has(vesselId);
    },
    [browseMode, expandedVesselIds],
  );

  /**
   * Vessels mode: vessel rows (collapsed by default), crew on expand.
   * Crew mode: only letter-matching crew rows — vessel name is subtitle context,
   * so the name column always starts with the selected letter.
   */
  const displayRows = useMemo((): CrewYearRow[] => {
    if (browseMode === 'crew') {
      const rows: CrewYearRow[] = [];
      for (const vessel of activeVessels) {
        for (const member of vessel.crew) {
          const role = member.position?.trim() || 'Crew';
          rows.push({
            userId: crewRowId(vessel.id, member.userId),
            name: member.name,
            position: `${role} · ${vessel.name}`,
            onboard: member.onboard,
            kind: 'crew',
          });
        }
      }
      rows.sort((a, b) => a.name.localeCompare(b.name));
      return rows;
    }

    const rows: CrewYearRow[] = [];
    for (const vessel of activeVessels) {
      const vesselKey = vesselRowId(vessel.id);
      const showThisCrew = isCrewVisibleForVessel(vessel.id);
      const crewKeys = showThisCrew
        ? vessel.crew.map((m) => crewRowId(vessel.id, m.userId))
        : [];
      const groupIds = [vesselKey, ...crewKeys];
      rows.push({
        userId: vesselKey,
        name: vessel.name,
        position: 'Vessel log',
        kind: 'vessel',
        rangeGroupIds: groupIds,
        collapsible: vessel.crew.length > 0,
        collapsed: !showThisCrew,
        crewCount: vessel.crew.length,
      });
      if (!showThisCrew) continue;
      for (const member of vessel.crew) {
        rows.push({
          userId: crewRowId(vessel.id, member.userId),
          name: member.name,
          position: member.position,
          onboard: member.onboard,
          kind: 'crew',
        });
      }
    }
    return rows;
  }, [activeVessels, browseMode, isCrewVisibleForVessel]);

  /** Map API logs straight into composite row keys (skip intermediate array). */
  const logsByRow = useMemo(() => {
    const vesselManagerById = new Map(
      vessels.map((v) => [v.id, v.vesselManagerId] as const),
    );
    const prefix = `${year}-`;
    const byUser = new Map<string, Map<string, DailyStatus>>();

    const setState = (rowKey: string, date: string, state: DailyStatus) => {
      let m = byUser.get(rowKey);
      if (!m) {
        m = new Map();
        byUser.set(rowKey, m);
      }
      m.set(date, state);
    };

    for (const log of logs) {
      if (!log.date?.startsWith(prefix)) continue;
      setState(crewRowId(log.vesselId, log.userId), log.date, log.state);
      const managerId = vesselManagerById.get(log.vesselId);
      if (managerId && log.userId === managerId) {
        setState(vesselRowId(log.vesselId), log.date, log.state);
      }
    }
    return byUser;
  }, [logs, vessels, year]);

  const statesByUser = useMemo(() => {
    const next = new Map<string, Map<string, DailyStatus>>();

    for (const vessel of activeVessels) {
      const vesselKey = vesselRowId(vessel.id);
      const vesselMap = logsByRow.get(vesselKey) ?? new Map<string, DailyStatus>();
      next.set(vesselKey, vesselMap);

      for (const member of vessel.crew) {
        const crewKey = crewRowId(vessel.id, member.userId);
        if (logSource === 'vessel') {
          const merged = new Map(vesselMap);
          const personal = logsByRow.get(crewKey);
          if (personal) {
            for (const [date, state] of personal) {
              if (state === 'on-leave') merged.set(date, 'on-leave');
            }
          }
          next.set(crewKey, merged);
        } else {
          next.set(crewKey, logsByRow.get(crewKey) ?? new Map());
        }
      }
    }
    return next;
  }, [activeVessels, logSource, logsByRow]);

  const mismatchesByUser = useMemo(() => {
    const next = new Map<string, Map<string, CrewYearDayMismatch>>();
    for (const vessel of activeVessels) {
      const vesselMap = logsByRow.get(vesselRowId(vessel.id));
      if (!vesselMap) continue;
      for (const member of vessel.crew) {
        const crewKey = crewRowId(vessel.id, member.userId);
        const personal = logsByRow.get(crewKey);
        if (!personal) continue;
        const dayMap = new Map<string, CrewYearDayMismatch>();
        for (const [date, personalState] of personal) {
          const vesselState = vesselMap.get(date);
          if (!vesselState || vesselState === personalState) continue;
          if (personalState === 'on-leave') continue;
          dayMap.set(date, { vessel: vesselState, personal: personalState });
        }
        if (dayMap.size > 0) next.set(crewKey, dayMap);
      }
    }
    return next;
  }, [activeVessels, logsByRow]);

  const mismatchYearCount = useMemo(() => {
    let n = 0;
    mismatchesByUser.forEach((m) => {
      n += m.size;
    });
    return n;
  }, [mismatchesByUser]);

  const crewCount = useMemo(
    () => activeVessels.reduce((sum, v) => sum + v.crew.length, 0),
    [activeVessels],
  );

  const handleDateSelect = useCallback((payload: CrewYearDateSelectPayload) => {
    setDateRange((prev) => {
      if (!prev.from || (prev.from && prev.to)) {
        setRangeScope(payload.scope);
        return { from: payload.dateKey, to: null };
      }
      if (payload.dateKey < prev.from) {
        return { from: payload.dateKey, to: prev.from };
      }
      return { from: prev.from, to: payload.dateKey };
    });
  }, []);

  const clearRange = useCallback(() => {
    setDateRange({ from: null, to: null });
    setRangeScope(null);
  }, []);

  const selectLetter = useCallback((next: string) => {
    setLetter(next);
    setExpandedVesselIds(new Set());
    setDateRange({ from: null, to: null });
    setRangeScope(null);
  }, []);

  const selectBrowseMode = useCallback((next: BrowseMode) => {
    setBrowseMode(next);
    setExpandedVesselIds(new Set());
    setDateRange({ from: null, to: null });
    setRangeScope(null);
  }, []);

  const handleVesselNameClick = useCallback((row: CrewYearRow) => {
    if (row.kind !== 'vessel' || !row.userId.startsWith('v:')) return;
    const vesselId = row.userId.slice(2);
    setExpandedVesselIds((prev) => {
      const next = new Set(prev);
      if (next.has(vesselId)) next.delete(vesselId);
      else next.add(vesselId);
      return next;
    });
    setDateRange({ from: null, to: null });
    setRangeScope(null);
  }, []);

  const visibleCrewCount = useMemo(() => {
    let n = 0;
    for (const v of activeVessels) {
      if (isCrewVisibleForVessel(v.id)) n += v.crew.length;
    }
    return n;
  }, [activeVessels, isCrewVisibleForVessel]);

  const resultSummary = useMemo(() => {
    const v = activeVessels.length;
    if (browseMode === 'vessels') {
      if (visibleCrewCount === 0) return `${v} vessel${v === 1 ? '' : 's'}`;
      return `${v} vessel${v === 1 ? '' : 's'} · ${visibleCrewCount} crew`;
    }
    return `${crewCount} crew · ${v} vessel${v === 1 ? '' : 's'}`;
  }, [browseMode, activeVessels.length, visibleCrewCount, crewCount]);

  if (isChecking) {
    return (
      <div className="space-y-4 p-1">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!isAdmin) return null;

  return (
    <div className="space-y-5">
      <CalendarPageHeader
        title="Fleet crew calendar"
        description="All vessels and active crew in one year grid — same vessel-vs-personal comparison as the vessel crew calendar."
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

      <div className="rounded-[14px] border border-border/70 bg-card px-3 py-2.5 dark:border-white/10 dark:bg-[#0c0f14]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="inline-flex items-center gap-0.5"
            role="tablist"
            aria-label="Browse by vessels or crew"
          >
            {(
              [
                { id: 'vessels' as const, label: 'Vessels', Icon: Ship },
                { id: 'crew' as const, label: 'Crew', Icon: Users },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = browseMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => selectBrowseMode(id)}
                  className={cn(
                    'relative flex h-7 items-center justify-center gap-1.5 rounded-[4px] px-2.5 text-[11px] font-semibold transition-colors',
                    active
                      ? 'bg-sky-500/10 text-sky-800 dark:text-sky-300'
                      : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200',
                  )}
                  style={
                    active
                      ? { boxShadow: 'inset 0 0 0 1.5px hsl(199 89% 48%)' }
                      : undefined
                  }
                >
                  <Icon className="h-3 w-3" />
                  {label}
                </button>
              );
            })}
          </div>

          <p className="text-[11px] tabular-nums text-muted-foreground">
            {loading ? (
              <Loader2 className="inline h-3.5 w-3.5 animate-spin" />
            ) : (
              <>
                <span className="font-semibold text-foreground">{letter}</span>
                <span className="mx-1.5 text-zinc-300 dark:text-zinc-600">·</span>
                {resultSummary}
              </>
            )}
          </p>
        </div>

        <div
          className="mt-2 flex flex-wrap gap-px"
          role="listbox"
          aria-label={`Filter ${browseMode} by first letter`}
        >
          {LETTER_KEYS.map((l) => {
            if (l === '#' && !lettersWithData.has('#')) return null;
            const hasData = lettersWithData.has(l);
            const active = letter === l;
            return (
              <button
                key={l}
                type="button"
                role="option"
                aria-selected={active}
                disabled={!hasData}
                title={
                  hasData
                    ? browseMode === 'vessels'
                      ? `Vessels starting with ${l}`
                      : `Crew starting with ${l}`
                    : undefined
                }
                onClick={() => selectLetter(l)}
                className={cn(
                  'relative z-0 flex h-7 w-6 shrink-0 items-center justify-center rounded-[4px]',
                  active && 'z-10 bg-sky-500/10',
                  !hasData && 'cursor-not-allowed opacity-35',
                )}
              >
                <span
                  className={cn(
                    'pointer-events-none flex h-6 w-[22px] items-center justify-center rounded-[4px] text-[10px] font-semibold tabular-nums',
                    active
                      ? 'text-sky-800 dark:text-sky-300'
                      : hasData
                        ? 'border border-zinc-200/80 bg-zinc-50/80 text-zinc-600 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-zinc-300'
                        : 'border border-zinc-200/50 bg-zinc-50/40 text-zinc-400 dark:border-white/[0.04] dark:bg-white/[0.02]',
                  )}
                  style={
                    active
                      ? { boxShadow: 'inset 0 0 0 1.5px hsl(199 89% 48%)' }
                      : undefined
                  }
                >
                  {l}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            {browseMode === 'vessels' ? (
              <Ship className="h-3.5 w-3.5" />
            ) : (
              <Users className="h-3.5 w-3.5" />
            )}
            {browseMode === 'vessels'
              ? visibleCrewCount > 0
                ? `${activeVessels.length} vessel${activeVessels.length === 1 ? '' : 's'} · ${visibleCrewCount} crew`
                : `${activeVessels.length} vessel${activeVessels.length === 1 ? '' : 's'} only`
              : `${crewCount} crew · ${activeVessels.length} vessel${activeVessels.length === 1 ? '' : 's'}`}
          </span>
          <span>·</span>
          <span>
            {logSource === 'vessel'
              ? 'Vessel states on crew · leave from personal logs'
              : 'Showing crew personal logs'}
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
        </div>
      </div>

      {loading && displayRows.length === 0 ? (
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : displayRows.length === 0 ? (
        <div className="rounded-[14px] border border-dashed border-border/70 px-4 py-12 text-center text-sm text-muted-foreground">
          {browseMode === 'vessels'
            ? `No vessels start with “${letter}”.`
            : `No crew start with “${letter}”.`}
        </div>
      ) : (
        <CrewYearCalendarGrid
          year={year}
          rows={displayRows}
          statesByUser={statesByUser}
          mismatchesByUser={mismatchesByUser}
          showMismatches={showMismatches}
          range={dateRange}
          rangeScope={rangeScope}
          onDateSelect={handleDateSelect}
          onRowNameClick={
            browseMode === 'vessels' ? handleVesselNameClick : undefined
          }
          recenterToken={recenterToken}
          dense
          maxBodyHeight={720}
        />
      )}

      {dateRange.from ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-sm">
          <p>
            Range{' '}
            <span className="font-semibold">{dateRange.from}</span>
            {dateRange.to ? (
              <>
                {' → '}
                <span className="font-semibold">{dateRange.to}</span>
              </>
            ) : (
              <> — click an end date</>
            )}
            {rangeScope?.mode === 'crew' || rangeScope?.mode === 'rows' ? (
              <>
                {' · '}
                <span className="font-semibold">{rangeScope.name}</span>
                {rangeScope.mode === 'crew' ? ' only' : ' block'}
              </>
            ) : (
              <> · all visible rows</>
            )}
          </p>
          <Button type="button" variant="ghost" size="sm" className="h-8" onClick={clearRange}>
            <X className="mr-1 h-3.5 w-3.5" />
            Clear
          </Button>
        </div>
      ) : null}
    </div>
  );
}

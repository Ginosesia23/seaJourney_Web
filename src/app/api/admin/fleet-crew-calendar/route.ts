import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { normalizeStateLogDate } from '@/supabase/database/queries';
import type { DailyStatus } from '@/lib/types';

export type FleetCrewCalendarCrewMember = {
  userId: string;
  name: string;
  position: string | null;
  onboard: boolean;
};

export type FleetCrewCalendarVessel = {
  id: string;
  name: string;
  vesselManagerId: string | null;
  crew: FleetCrewCalendarCrewMember[];
};

export type FleetCrewCalendarLog = {
  vesselId: string;
  userId: string;
  date: string;
  state: DailyStatus;
  isPartOfActivePassage?: boolean;
};

const LOG_PAGE = 1000;
const VESSEL_BATCH = 12;

function displayName(profile: {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
}) {
  const name = [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
  return name || profile.email || 'Crew member';
}

function chunkIds<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * PostgREST caps each response (~1000 rows). Page through every vessel batch
 * so a full fleet year is not truncated into mostly-blank cells.
 */
async function fetchYearLogsForVessels(
  vesselIds: string[],
  yearStart: string,
  yearEnd: string,
): Promise<{ rows: Record<string, unknown>[]; error: { message?: string; code?: string } | null }> {
  if (vesselIds.length === 0) return { rows: [], error: null };

  const all: Record<string, unknown>[] = [];
  let dateColumn: 'date' | 'log_date' = 'date';

  // Probe once so we know which date column exists.
  {
    const probe = await supabaseAdmin
      .from('daily_state_logs')
      .select('user_id, vessel_id, date, state, is_part_of_active_passage')
      .in('vessel_id', vesselIds.slice(0, 1))
      .gte('date', yearStart)
      .lte('date', yearEnd)
      .order('date', { ascending: true })
      .range(0, 0);

    if (
      probe.error &&
      (probe.error.message?.includes('column "date"') || probe.error.code === '42703')
    ) {
      dateColumn = 'log_date';
    } else if (probe.error) {
      return { rows: [], error: probe.error };
    }
  }

  const selectCols =
    dateColumn === 'date'
      ? 'id, user_id, vessel_id, date, state, is_part_of_active_passage'
      : 'id, user_id, vessel_id, log_date, state, is_part_of_active_passage';

  for (const batch of chunkIds(vesselIds, VESSEL_BATCH)) {
    let offset = 0;
    for (;;) {
      const query = supabaseAdmin
        .from('daily_state_logs')
        .select(selectCols)
        .in('vessel_id', batch)
        .gte(dateColumn, yearStart)
        .lte(dateColumn, yearEnd)
        .order(dateColumn, { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + LOG_PAGE - 1);

      const { data, error } = await query;
      if (error) return { rows: [], error };

      const page = data ?? [];
      all.push(...page);
      if (page.length < LOG_PAGE) break;
      offset += LOG_PAGE;
    }
  }

  return { rows: all, error: null };
}

/**
 * GET /api/admin/fleet-crew-calendar
 * Admin-only fleet view of vessel + crew calendars for a year.
 *
 * Query:
 * - year (required) — yyyy
 * - vesselIds (optional) — comma-separated; omit for all vessels with active crew
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const yearRaw = req.nextUrl.searchParams.get('year');
  const year = Number(yearRaw);
  if (!Number.isFinite(year) || year < 2000 || year > 2100) {
    return NextResponse.json(
      { error: 'Missing or invalid query param: year' },
      { status: 400 },
    );
  }

  const vesselIdsParam = req.nextUrl.searchParams.get('vesselIds');
  const requestedVesselIds = vesselIdsParam
    ? [...new Set(vesselIdsParam.split(',').map((s) => s.trim()).filter(Boolean))]
    : null;

  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  try {
    let assignmentQuery = supabaseAdmin
      .from('vessel_assignments')
      .select('vessel_id, user_id, position, onboard, start_date, end_date')
      .is('end_date', null)
      .order('start_date', { ascending: false });

    if (requestedVesselIds?.length) {
      assignmentQuery = assignmentQuery.in('vessel_id', requestedVesselIds);
    }

    const { data: assignments, error: assignmentError } = await assignmentQuery;
    if (assignmentError) {
      return NextResponse.json(
        { error: assignmentError.message || 'Failed to load assignments' },
        { status: 500 },
      );
    }

    const assignmentRows = assignments || [];
    const vesselIdSet = new Set<string>(
      assignmentRows.map((a) => a.vessel_id as string).filter(Boolean),
    );

    if (requestedVesselIds?.length) {
      for (const id of requestedVesselIds) vesselIdSet.add(id);
    }

    const vesselIds = [...vesselIdSet];
    if (vesselIds.length === 0) {
      return NextResponse.json({
        year,
        vessels: [] as FleetCrewCalendarVessel[],
        logs: [] as FleetCrewCalendarLog[],
      });
    }

    const [{ data: vessels, error: vesselsError }, { data: profiles, error: profilesError }] =
      await Promise.all([
        supabaseAdmin
          .from('vessels')
          .select('id, name, vessel_manager_id')
          .in('id', vesselIds)
          .order('name', { ascending: true }),
        (() => {
          const userIds = [
            ...new Set(assignmentRows.map((a) => a.user_id as string).filter(Boolean)),
          ];
          if (userIds.length === 0) {
            return Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null });
          }
          return supabaseAdmin
            .from('users')
            .select('id, first_name, last_name, email, role')
            .in('id', userIds);
        })(),
      ]);

    if (vesselsError) {
      return NextResponse.json(
        { error: vesselsError.message || 'Failed to load vessels' },
        { status: 500 },
      );
    }
    if (profilesError) {
      return NextResponse.json(
        { error: profilesError.message || 'Failed to load crew profiles' },
        { status: 500 },
      );
    }

    const profileMap = new Map(
      (profiles || []).map((p) => [p.id as string, p as {
        id: string;
        first_name?: string | null;
        last_name?: string | null;
        email?: string | null;
        role?: string | null;
      }]),
    );

    const crewByVessel = new Map<string, FleetCrewCalendarCrewMember[]>();
    for (const a of assignmentRows) {
      const vesselId = a.vessel_id as string;
      const userId = a.user_id as string;
      const profile = profileMap.get(userId);
      if (profile && (profile.role || '').toLowerCase() === 'vessel') continue;

      const list = crewByVessel.get(vesselId) ?? [];
      if (list.some((c) => c.userId === userId)) continue;
      list.push({
        userId,
        name: profile ? displayName(profile) : 'Crew member',
        position: (a.position as string | null) ?? null,
        onboard: Boolean(a.onboard),
      });
      crewByVessel.set(vesselId, list);
    }

    for (const [, list] of crewByVessel) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }

    const vesselPayload: FleetCrewCalendarVessel[] = (vessels || []).map((v) => ({
      id: v.id as string,
      name: (v.name as string) || 'Vessel',
      vesselManagerId: (v.vessel_manager_id as string | null) ?? null,
      crew: crewByVessel.get(v.id as string) ?? [],
    }));

    const { rows: logsData, error: logsError } = await fetchYearLogsForVessels(
      vesselIds,
      yearStart,
      yearEnd,
    );

    if (logsError) {
      return NextResponse.json(
        { error: logsError.message || 'Failed to load vessel logs' },
        { status: 500 },
      );
    }

    const logs: FleetCrewCalendarLog[] = [];
    for (const row of logsData) {
      const date =
        normalizeStateLogDate(row.date ?? row.log_date) ??
        (typeof row.date === 'string' ? row.date : null) ??
        (typeof row.log_date === 'string' ? row.log_date : null);
      if (!date || !date.startsWith(`${year}-`)) continue;
      const vesselId = row.vessel_id as string | undefined;
      const userId = row.user_id as string | undefined;
      const state = row.state as DailyStatus | undefined;
      if (!vesselId || !userId || !state) continue;
      logs.push({
        vesselId,
        userId,
        date,
        state,
        isPartOfActivePassage: Boolean(row.is_part_of_active_passage),
      });
    }

    return NextResponse.json({ year, vessels: vesselPayload, logs });
  } catch (err) {
    console.error('[admin/fleet-crew-calendar]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}

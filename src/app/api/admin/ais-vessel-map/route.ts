import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { AIS_PROVIDER_STALE_AFTER_MS } from '@/lib/ais/constants';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

export const dynamic = 'force-dynamic';

type VesselRow = {
  id: string;
  name: string | null;
  mmsi: string | null;
  imo: string | null;
  vessel_manager_id: string | null;
  ais_tracking_enabled: boolean | null;
  ais_provider_poll_enabled: boolean | null;
  ais_last_sync_at: string | null;
  ais_last_position_at: string | null;
  ais_last_speed: number | string | null;
  ais_last_nav_status: string | null;
  ais_last_sync_error: string | null;
};

type StatusRow = {
  vessel_id: string;
  latitude: number | string | null;
  longitude: number | string | null;
  speed_kn: number | string | null;
  course: number | string | null;
  heading: number | string | null;
  raw_navigation_status: string | null;
  seajourney_state: string | null;
  provider_timestamp: string | null;
  fetched_at: string | null;
  refresh_error: string | null;
};

type ObservationRow = {
  vessel_id: string;
  latitude: number | string | null;
  longitude: number | string | null;
  speed_kn: number | string | null;
  course: number | string | null;
  heading: number | string | null;
  raw_navigation_status: string | null;
  seajourney_state: string | null;
  provider_timestamp: string | null;
  fetched_at: string | null;
};

function num(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function validCoord(lat: number | null, lng: number | null): boolean {
  return (
    lat != null &&
    lng != null &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

async function loadInChunks<T>(
  ids: string[],
  loader: (chunk: string[]) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    out.push(...(await loader(ids.slice(i, i + 100))));
  }
  return out;
}

/**
 * GET /api/admin/ais-vessel-map
 * Last stored AIS fix for every actively tracked vessel. Database only — no provider fetch.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    const [{ data: trackedVessels, error: vesselError }, { data: crewUsers, error: crewError }] =
      await Promise.all([
        supabaseAdmin
          .from('vessels')
          .select(
            'id, name, mmsi, imo, vessel_manager_id, ais_tracking_enabled, ais_provider_poll_enabled, ais_last_sync_at, ais_last_position_at, ais_last_speed, ais_last_nav_status, ais_last_sync_error',
          )
          .or('ais_tracking_enabled.eq.true,ais_provider_poll_enabled.eq.true'),
        supabaseAdmin
          .from('users')
          .select('id, active_vessel_id')
          .eq('ais_live_tracking_enabled', true)
          .in('role', ['crew', 'captain']),
      ]);

    if (vesselError) {
      console.error('[admin/ais-vessel-map] vessels', vesselError);
      return NextResponse.json({ error: 'Failed to load tracked vessels' }, { status: 500 });
    }
    if (crewError) {
      console.error('[admin/ais-vessel-map] crew', crewError);
      return NextResponse.json({ error: 'Failed to load crew trackers' }, { status: 500 });
    }

    const vesselById = new Map<string, VesselRow>();
    for (const row of (trackedVessels ?? []) as VesselRow[]) {
      vesselById.set(row.id, row);
    }

    const crewIds = ((crewUsers ?? []) as Array<{ id: string; active_vessel_id: string | null }>).map(
      (user) => user.id,
    );
    const crewVesselIds = new Set<string>();
    for (const user of (crewUsers ?? []) as Array<{ active_vessel_id: string | null }>) {
      if (user.active_vessel_id) crewVesselIds.add(user.active_vessel_id);
    }

    if (crewIds.length > 0) {
      const todayIso = new Date().toISOString().slice(0, 10);
      const assignments = await loadInChunks(crewIds, async (chunk) => {
        const { data, error } = await supabaseAdmin
          .from('vessel_assignments')
          .select('vessel_id')
          .in('user_id', chunk)
          .or(`end_date.is.null,end_date.gte.${todayIso}`);
        if (error) throw error;
        return (data ?? []) as Array<{ vessel_id: string | null }>;
      });
      for (const assignment of assignments) {
        if (assignment.vessel_id) crewVesselIds.add(assignment.vessel_id);
      }
    }

    const missingIds = [...crewVesselIds].filter((id) => !vesselById.has(id));
    if (missingIds.length > 0) {
      const extra = await loadInChunks(missingIds, async (chunk) => {
        const { data, error } = await supabaseAdmin
          .from('vessels')
          .select(
            'id, name, mmsi, imo, vessel_manager_id, ais_tracking_enabled, ais_provider_poll_enabled, ais_last_sync_at, ais_last_position_at, ais_last_speed, ais_last_nav_status, ais_last_sync_error',
          )
          .in('id', chunk);
        if (error) throw error;
        return (data ?? []) as VesselRow[];
      });
      for (const row of extra) vesselById.set(row.id, row);
    }

    const vesselIds = [...vesselById.keys()];
    const statusRows =
      vesselIds.length === 0
        ? []
        : await loadInChunks(vesselIds, async (chunk) => {
            const { data, error } = await supabaseAdmin
              .from('vessel_ais_status')
              .select(
                'vessel_id, latitude, longitude, speed_kn, course, heading, raw_navigation_status, seajourney_state, provider_timestamp, fetched_at, refresh_error',
              )
              .in('vessel_id', chunk);
            if (error) throw error;
            return (data ?? []) as StatusRow[];
          });

    const statusByVessel = new Map(statusRows.map((row) => [row.vessel_id, row]));

    const missingPositionIds = vesselIds.filter((id) => {
      const status = statusByVessel.get(id);
      return !validCoord(num(status?.latitude), num(status?.longitude));
    });

    const fallbackByVessel = new Map<string, ObservationRow>();
    if (missingPositionIds.length > 0) {
      const observations = await Promise.all(
        missingPositionIds.map(async (vesselId) => {
          const { data, error } = await supabaseAdmin
            .from('ais_observations')
            .select(
              'vessel_id, latitude, longitude, speed_kn, course, heading, raw_navigation_status, seajourney_state, provider_timestamp, fetched_at',
            )
            .eq('vessel_id', vesselId)
            .not('latitude', 'is', null)
            .not('longitude', 'is', null)
            .order('fetched_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (error) throw error;
          return data as ObservationRow | null;
        }),
      );
      for (const observation of observations) {
        if (observation?.vessel_id) fallbackByVessel.set(observation.vessel_id, observation);
      }
    }

    const managerIds = [
      ...new Set(
        [...vesselById.values()]
          .map((vessel) => vessel.vessel_manager_id)
          .filter((id): id is string => !!id),
      ),
    ];
    const managers =
      managerIds.length === 0
        ? []
        : await loadInChunks(managerIds, async (chunk) => {
            const { data, error } = await supabaseAdmin
              .from('users')
              .select('id, first_name, last_name, email, username')
              .in('id', chunk);
            if (error) throw error;
            return (data ?? []) as Array<{
              id: string;
              first_name: string | null;
              last_name: string | null;
              email: string | null;
              username: string | null;
            }>;
          });
    const managerById = new Map(managers.map((manager) => [manager.id, manager]));

    const nowMs = Date.now();
    const vessels = [...vesselById.values()]
      .map((vessel) => {
        const status = statusByVessel.get(vessel.id);
        const fallback = fallbackByVessel.get(vessel.id);
        const lat = num(status?.latitude) ?? num(fallback?.latitude);
        const lng = num(status?.longitude) ?? num(fallback?.longitude);
        const hasPosition = validCoord(lat, lng);
        const positionAt =
          status?.provider_timestamp ||
          vessel.ais_last_position_at ||
          fallback?.provider_timestamp ||
          status?.fetched_at ||
          fallback?.fetched_at ||
          null;
        const fetchedAt = status?.fetched_at || fallback?.fetched_at || vessel.ais_last_sync_at;
        const positionMs = positionAt ? Date.parse(positionAt) : NaN;
        const manager = vessel.vessel_manager_id
          ? managerById.get(vessel.vessel_manager_id)
          : null;
        const managerName = manager
          ? [manager.first_name, manager.last_name].filter(Boolean).join(' ').trim() ||
            manager.username ||
            manager.email
          : null;

        return {
          id: vessel.id,
          name: vessel.name || 'Unnamed vessel',
          mmsi: vessel.mmsi,
          imo: vessel.imo,
          managerId: vessel.vessel_manager_id,
          managerName,
          trackingEnabled: vessel.ais_tracking_enabled === true,
          pollEnabled: vessel.ais_provider_poll_enabled === true,
          crewTracked: crewVesselIds.has(vessel.id),
          lat: hasPosition ? lat : null,
          lng: hasPosition ? lng : null,
          speedKn: num(status?.speed_kn) ?? num(fallback?.speed_kn) ?? num(vessel.ais_last_speed),
          course: num(status?.course) ?? num(fallback?.course),
          heading: num(status?.heading) ?? num(fallback?.heading),
          state: status?.seajourney_state || fallback?.seajourney_state || null,
          navStatus:
            status?.raw_navigation_status ||
            fallback?.raw_navigation_status ||
            vessel.ais_last_nav_status,
          positionAt,
          fetchedAt,
          stale:
            Number.isFinite(positionMs) && nowMs - positionMs > AIS_PROVIDER_STALE_AFTER_MS,
          error: status?.refresh_error || vessel.ais_last_sync_error,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json({
      vessels,
      counts: {
        tracked: vessels.length,
        mapped: vessels.filter((vessel) => vessel.lat != null && vessel.lng != null).length,
        stale: vessels.filter((vessel) => vessel.stale).length,
        missingPosition: vessels.filter((vessel) => vessel.lat == null || vessel.lng == null)
          .length,
      },
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[admin/ais-vessel-map]', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

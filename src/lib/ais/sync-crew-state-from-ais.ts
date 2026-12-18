/**
 * Live AIS sea-service tracking for premium crew.
 *
 * Architecture (crew vs vessel):
 *   • Vessel AIS polling is owned by the adaptive vessel scheduler + cron.
 *     Crew leave NEVER stops or slows vessel Datalastic fetches.
 *   • This module only decides whether a given CREW MEMBER may receive
 *     AIS-derived sea-service credit from the shared vessel AIS cache.
 *
 * For each opted-in crew user with an active vessel assignment:
 *   1. Skip if the crew member is on leave / off board (authoritative DB).
 *   2. READ central vessel AIS (cache) — do not control vessel fetch schedule.
 *   3. Record a `crew_ais_state_samples` row for the crew's local "today".
 *   4. Re-aggregate today's samples → daily sea-service state (≥4h underway).
 *   5. Upsert `daily_state_logs` with `[AIS auto]` (never clobber manual /
 *      on-leave entries).
 *
 * On Leave stays in force on later days until the crew member sets an onboard
 * state. A new day with no log yet is written as on-leave, not from AIS.
 * Returning from leave resumes from that onboard day only — there is no
 * backfill of AIS sea-service for leave days.
 */

import { getVesselAIS } from '@/lib/ais/ais-service';
import type { DatalasticVesselPosition } from '@/lib/datalastic/client';
import {
  buildAisStateNote,
  isAisPositionStale,
  logDateForLiveAisSync,
} from '@/lib/ais/map-ais-to-state';
import {
  aggregateCrewDailyState,
  type CrewAisSample,
  type CrewDailyStateAggregate,
} from '@/lib/ais/aggregate-crew-daily-state';
import type { AisAnalyzeOptions } from '@/lib/ais/analyze-daily-state';
import {
  LIVE_SAMPLE_THRESHOLDS,
} from '@/lib/ais/resolve-live-sample-state';
import {
  recordPlaceMemoryVisit,
} from '@/lib/ais/place-memory';
import { reverseGeocodeStructured } from '@/lib/geocoding/reverse-geocode';
import {
  AIS_LEAVE_PAUSE_LOG_NOTE,
  ONBOARD_TOGGLE_LOG_NOTE,
  clearSpuriousOnboardToggleLeaveLogs,
  isCrewEligibleForAisSeaService,
  isSpuriousOnboardToggleLeaveLog,
  shouldForceOnLeaveFromOnboardTracker,
} from '@/lib/crew-rotation/onboard-leave-side-effects';
import { sendUserNotification } from '@/lib/notifications/send-user-notification';
import type { DailyStatus } from '@/lib/types';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  CREW_PREMIUM_PLUS_TIERS,
  hasActiveSubscription,
  VESSEL_MANAGED_FREE_TIERS,
} from '@/supabase/database/subscription-helpers';

export type CrewAisSyncResult = {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  userId: string;
  vesselId?: string | null;
  sampleId?: string | null;
  sampleState?: DailyStatus | null;
  aggregatedState?: DailyStatus | null;
  aggregatedReason?: string | null;
  sampleCount?: number;
  logDate?: string | null;
};

/**
 * Cached-per-cron-run central AIS snapshot, keyed by vessel id.
 * Prevents duplicate provider calls for multiple crew on the same vessel.
 */
type PositionCache = Map<
  string,
  Awaited<ReturnType<typeof getVesselAIS>> | null
>;

type CrewCandidate = {
  userId: string;
  vesselId: string;
  mmsi: string | null;
  imo: string | null;
};

/** Number of days of samples to keep. Older rows are trimmed by the cron. */
const SAMPLE_RETENTION_DAYS = 8;

/**
 * Sync a single crew user. If `position` is provided, we skip the Datalastic
 * call and use it (the batched cron uses this to dedupe by vessel). Otherwise
 * we fetch the position ourselves.
 */
export async function syncCrewStateFromAis(
  candidate: CrewCandidate,
  options?: {
    /** Precomputed central AIS snapshot (skips provider). Pass `null` to reject. */
    position?: Awaited<ReturnType<typeof getVesselAIS>> | null;
    /** Override log date (defaults to server-side today). */
    logDate?: string | null;
  },
): Promise<CrewAisSyncResult> {
  const { userId, vesselId, mmsi, imo } = candidate;

  if (!mmsi && !imo) {
    return recordUserSyncError(userId, {
      ok: false,
      skipped: true,
      reason:
        'Active vessel has no MMSI or IMO on file — cannot fetch AIS position.',
      userId,
      vesselId,
    });
  }

  try {
    const logDate = logDateForLiveAisSync(options?.logDate);

    // Crew eligibility only — never touches vessel AIS scheduling metadata.
    const eligibility = await isCrewEligibleForAisSeaService(
      userId,
      vesselId,
      logDate,
    );
    if (!eligibility.eligible) {
      // Keep On Leave on the calendar for this day. AIS must not open a new
      // sea-service row while the crew member is still on leave.
      const fromOnboardTracker = await shouldForceOnLeaveFromOnboardTracker(
        userId,
        vesselId,
        logDate,
      );
      if (eligibility.carryOnLeaveForward || fromOnboardTracker) {
        const { data: existingLeaveLog } = await supabaseAdmin
          .from('daily_state_logs')
          .select('id, state, notes')
          .eq('user_id', userId)
          .eq('vessel_id', vesselId)
          .eq('date', logDate)
          .maybeSingle();

        if (existingLeaveLog?.state !== 'on-leave') {
          await supabaseAdmin.from('daily_state_logs').upsert(
            {
              user_id: userId,
              vessel_id: vesselId,
              date: logDate,
              state: 'on-leave',
              notes: fromOnboardTracker
                ? ONBOARD_TOGGLE_LOG_NOTE
                : AIS_LEAVE_PAUSE_LOG_NOTE,
            },
            { onConflict: 'user_id,vessel_id,date' },
          );
        }
      }

      // Drop any same-day AIS samples so a later re-aggregate cannot revive
      // vessel underway/at-anchor onto a leave day.
      const { error: clearSamplesErr } = await supabaseAdmin
        .from('crew_ais_state_samples')
        .delete()
        .eq('user_id', userId)
        .eq('vessel_id', vesselId)
        .eq('sample_date', logDate);
      if (clearSamplesErr) {
        console.warn(
          '[crew-ais-sync] leave sample cleanup failed',
          userId,
          clearSamplesErr.message,
        );
      }

      await supabaseAdmin
        .from('users')
        .update({
          ais_live_last_sync_at: new Date().toISOString(),
          ais_live_last_sync_error: null,
        })
        .eq('id', userId);

      return {
        ok: true,
        skipped: true,
        reason:
          eligibility.reason ??
          'Crew not eligible for AIS sea-service (on leave / off board).',
        userId,
        vesselId,
      };
    }

    // Repair false tracker leave stamps (default onboard=false was briefly
    // treated as leave) so AIS can resume writing sea-service.
    try {
      await clearSpuriousOnboardToggleLeaveLogs({
        crewUserId: userId,
        vesselId,
        fromIso: logDate,
      });
    } catch (err) {
      console.warn('[crew-ais-sync] spurious leave cleanup failed', userId, err);
    }

    // Default: cache-only. Vessel cron owns due provider fetches.
    // Pass force via options.position from a deliberate refresh path if needed.
    const aisSnapshot =
      options?.position !== undefined
        ? options.position
        : await getVesselAIS(vesselId, {
            refreshIfStale: false,
            triggerSource: 'crew-sync',
          });

    if (!aisSnapshot?.rawPosition) {
      return recordUserSyncError(userId, {
        ok: false,
        skipped: true,
        reason:
          aisSnapshot?.refreshError ??
          'AIS provider returned no position for this vessel.',
        userId,
        vesselId,
      });
    }

    const position = aisSnapshot.rawPosition;

    if (isAisPositionStale(position)) {
      return recordUserSyncError(userId, {
        ok: false,
        skipped: true,
        reason: 'Latest AIS position is older than 6 hours — sample skipped.',
        userId,
        vesselId,
      });
    }

    const navStatus = aisSnapshot.rawNavigationStatus;
    const speedKn = aisSnapshot.speedKn;
    const lat = aisSnapshot.latitude;
    const lon = aisSnapshot.longitude;

    // Use the vessel-level classified state from the central AIS service.
    const state = aisSnapshot.state;

    const locationContext = await loadLocationContext(lat, lon);
    const previousDay = await loadPreviousDayContext(userId, vesselId, logDate);

    const { data: prevSampleRow } = await supabaseAdmin
      .from('crew_ais_state_samples')
      .select('state')
      .eq('user_id', userId)
      .eq('vessel_id', vesselId)
      .order('sampled_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const previousSampleState = (prevSampleRow?.state as DailyStatus) ?? null;

    if (
      state === 'at-anchor' ||
      state === 'in-port' ||
      state === 'in-yard'
    ) {
      void recordPlaceMemoryVisit({
        vesselId,
        lat,
        lon,
        state,
        placeName: locationContext?.endOfDayPlaceName ?? null,
      });
    }

    console.log('[crew-ais-sync] central AIS sample state', {
      userId,
      resolvedState: state,
      source: aisSnapshot.source,
      stale: aisSnapshot.stale,
      speedKn,
      navStatus,
    });

    // 1. Insert a 30-minute sample. Duplicate bucket → soft skip (23505).
    const { data: sample, error: sampleError } = await supabaseAdmin
      .from('crew_ais_state_samples')
      .insert({
        user_id: userId,
        vessel_id: vesselId,
        sample_date: logDate,
        sampled_at: new Date().toISOString(),
        ais_position_at: position.last_position_UTC ?? null,
        state,
        nav_status: navStatus,
        speed_kn: speedKn,
        lat,
        lon,
        raw_position: position as unknown as Record<string, unknown>,
      })
      .select('id')
      .maybeSingle();

    let alreadySampledThisHour = false;
    if (sampleError) {
      if ((sampleError as any).code === '23505') {
        alreadySampledThisHour = true;
      } else {
        throw sampleError;
      }
    }

    // 2. Load all of today's samples and aggregate into a daily state, using
    //    the same analyzer the AIS history import uses. We enrich the call with:
    //      * previousDay — yesterday's resolved state + last-known coords, so
    //        stationary states can carry forward when the vessel didn't move
    //        overnight (matches the anchor→port disambiguation heuristics).
    //      * locationContext — reverse-geocoded end-of-day place name +
    //        populated-area flag; disambiguates "anchored offshore" vs
    //        "moored in harbor" when AIS nav status is ambiguous.
    const { data: todaySamples, error: samplesLoadError } = await supabaseAdmin
      .from('crew_ais_state_samples')
      .select(
        'state, sampled_at, nav_status, speed_kn, lat, lon, raw_position',
      )
      .eq('user_id', userId)
      .eq('sample_date', logDate)
      .order('sampled_at', { ascending: true });

    if (samplesLoadError) throw samplesLoadError;

    const storedSamples: CrewAisSample[] = (todaySamples ?? []).map((s) => ({
      state: s.state as DailyStatus,
      sampledAt: s.sampled_at as string,
      navStatus: (s.nav_status as string) ?? null,
      speedKn: (s.speed_kn as number) ?? null,
      lat: (s.lat as number) ?? null,
      lon: (s.lon as number) ?? null,
      rawPosition: (s.raw_position as DatalasticVesselPosition) ?? null,
    }));

    // Include the freshly-fetched position as an in-memory sample too. When
    // the insert succeeded it's already in `storedSamples`; when it hit the
    // "already sampled this hour" 23505 conflict, adding it here still lets
    // the aggregator see the current data. This matches the preview endpoint
    // (which also runs on stored + synthetic fresh sample), so the sync's
    // verdict is always identical to what the debug panel shows.
    const freshSample: CrewAisSample = {
      state,
      sampledAt: new Date().toISOString(),
      navStatus,
      speedKn,
      lat,
      lon,
      rawPosition: position,
    };
    // De-duplicate by timestamp (`sampled_at` collides when the insert
    // succeeded a moment ago).
    const hasFreshAlready = storedSamples.some(
      (s) => Math.abs(Date.parse(s.sampledAt) - Date.parse(freshSample.sampledAt)) < 2000,
    );
    const asAggregatorInput: CrewAisSample[] = hasFreshAlready
      ? storedSamples
      : [...storedSamples, freshSample];

    // `previousDay` was loaded above (before the per-sample resolver call)
    // so we could pass it in as the yesterday-anchor. Reuse the same object
    // here for the daily aggregate — no need to double-query.
    const aggregate: CrewDailyStateAggregate = aggregateCrewDailyState(
      asAggregatorInput,
      { previousDay, locationContext },
    );

    console.log('[crew-ais-sync]', {
      userId,
      logDate,
      storedSampleCount: storedSamples.length,
      addedFreshSample: !hasFreshAlready,
      freshMappedState: state,
      freshNavStatus: navStatus,
      aggregateState: aggregate.state,
      aggregateReason: aggregate.reason,
      alreadySampledThisHour,
    });

    // 3. Upsert `daily_state_logs` under the CREW user (not the manager). We
    //    only overwrite if the crew hasn't already set a different state manually
    //    for today — check for existing note prefixes to avoid clobbering user
    //    intent. Manual entries have no `[AIS auto]` prefix.
    const noteBase = buildAisStateNote(position);
    const underwayHoursFromMetrics = aggregate.metrics?.underwayDurationMs
      ? (aggregate.metrics.underwayDurationMs / (60 * 60 * 1000)).toFixed(1)
      : null;
    const noteExtras: string[] = [];
    noteExtras.push(`daily: ${aggregate.state}`);
    noteExtras.push(`${aggregate.sampleCount} samples`);
    if (underwayHoursFromMetrics) noteExtras.push(`${underwayHoursFromMetrics}h underway`);
    if (aggregate.seaDayRuleFired) noteExtras.push('sea day ≥ 4h');
    if (locationContext?.endOfDayPlaceName)
      noteExtras.push(`@${locationContext.endOfDayPlaceName}`);
    const aggregatedNote = `${noteBase} · ${noteExtras.join(' · ')}`;

    const { data: existingLog } = await supabaseAdmin
      .from('daily_state_logs')
      .select('id, state, notes')
      .eq('user_id', userId)
      .eq('vessel_id', vesselId)
      .eq('date', logDate)
      .maybeSingle();

    const spuriousToggleLeave = existingLog
      ? await isSpuriousOnboardToggleLeaveLog({
          crewUserId: userId,
          vesselId,
          dateIso: logDate,
          state: existingLog.state as string | undefined,
          notes: existingLog.notes as string | null | undefined,
        })
      : false;

    // Real on-leave / non-AIS notes stay protected. Spurious tracker stamps
    // written when default onboard=false was mistaken for leave can be replaced.
    const isManuallyOverridden =
      existingLog &&
      !spuriousToggleLeave &&
      (existingLog.state === 'on-leave' ||
        (typeof existingLog.notes === 'string' &&
          !existingLog.notes.startsWith('[AIS')));

    console.log('[crew-ais-sync] daily_state_log guard', {
      existingLogFound: !!existingLog,
      existingState: existingLog?.state ?? null,
      existingNotes: existingLog?.notes ?? null,
      spuriousToggleLeave,
      isManuallyOverridden,
      willUpsert: !isManuallyOverridden,
      newState: aggregate.state,
    });

    if (!isManuallyOverridden) {
      const isUnderway = aggregate.state === 'underway';
      const { data: upserted, error: upsertError } = await supabaseAdmin
        .from('daily_state_logs')
        .upsert(
          {
            user_id: userId,
            vessel_id: vesselId,
            date: logDate,
            state: aggregate.state,
            ...(isUnderway ? { is_part_of_active_passage: false } : {}),
            notes: aggregatedNote,
          },
          { onConflict: 'user_id,vessel_id,date' },
        )
        .select('id, state, notes')
        .maybeSingle();

      if (upsertError) throw upsertError;
      console.log('[crew-ais-sync] daily_state_log upsert result', {
        upsertedId: upserted?.id ?? null,
        upsertedState: upserted?.state ?? null,
      });
    }

    // 4. Bookkeeping on the users row.
    await supabaseAdmin
      .from('users')
      .update({
        ais_live_last_sync_at: new Date().toISOString(),
        ais_live_last_sync_error: null,
      })
      .eq('id', userId);

    // 5. State-change detection → push notification (central AIS state transitions).
    if (
      !alreadySampledThisHour &&
      previousSampleState &&
      previousSampleState !== state &&
      shouldNotifyForTransition({
        previousState: previousSampleState,
        newState: state,
        resolutionConfidence: 'explicit-ais',
        distanceNm: null,
        speedKn,
      })
    ) {
      void notifyCrewOfStateChange({
        userId,
        vesselId,
        previousState: previousSampleState,
        newState: state,
        placeName: locationContext?.endOfDayPlaceName ?? null,
        speedKn,
      });
    } else if (
      !alreadySampledThisHour &&
      previousSampleState &&
      previousSampleState !== state
    ) {
      console.log('[crew-ais-sync] suppressed state-change notification', {
        userId,
        transition: `${previousSampleState} → ${state}`,
        reason: 'below movement/confidence threshold',
      });
    }

    return {
      ok: true,
      userId,
      vesselId,
      sampleId: (sample?.id as string) ?? null,
      sampleState: state,
      aggregatedState: aggregate.state,
      aggregatedReason: aggregate.reason,
      sampleCount: aggregate.sampleCount,
      logDate,
      reason: alreadySampledThisHour
        ? 'Already sampled this hour — re-aggregated today from stored samples.'
        : undefined,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Crew AIS sync failed';
    return recordUserSyncError(userId, {
      ok: false,
      reason: message,
      userId,
      vesselId,
    });
  }
}

/**
 * Decide whether a transition is real enough to buzz the user's phone.
 *
 * We only get here when the resolved state changed AND we recorded a new
 * hourly sample. This is the last-mile guard against "junk" transitions:
 *
 *   • Transitions BETWEEN stationary states (at-anchor ↔ in-port) that
 *     aren't accompanied by real movement are almost always geo/label
 *     flips (same location, different geocoder verdict). Suppressed.
 *   • Transitions TO underway when the vessel hasn't actually moved and
 *     isn't going fast are drift noise. Suppressed.
 *   • Transitions FROM underway to a stationary state are always real —
 *     the vessel just arrived somewhere.
 *   • Transitions to/from in-yard (aground) are AIS-confirmed and always
 *     material.
 */
function shouldNotifyForTransition(args: {
  previousState: DailyStatus;
  newState: DailyStatus;
  resolutionConfidence: string;
  distanceNm: number | null;
  speedKn: number | null;
}): boolean {
  const { previousState, newState, distanceNm, speedKn } = args;

  const isStationary = (s: DailyStatus) =>
    s === 'at-anchor' || s === 'in-port' || s === 'in-yard';

  // in-yard transitions are AIS-confirmed (nav code 6) — always notify.
  if (previousState === 'in-yard' || newState === 'in-yard') return true;

  // Arrived: any → stationary. Always material — the vessel just settled.
  if (previousState === 'underway' && isStationary(newState)) return true;

  // Departed: stationary → underway. Need real movement OR real speed to
  // filter drift noise. If we have no distance info (first sample), trust
  // the resolver's decision (it already required nav-status or speed).
  if (isStationary(previousState) && newState === 'underway') {
    if (distanceNm == null) return true;
    if (distanceNm > LIVE_SAMPLE_THRESHOLDS.SAME_LOCATION_RADIUS_NM) return true;
    if ((speedKn ?? 0) >= LIVE_SAMPLE_THRESHOLDS.UNAMBIGUOUS_UNDERWAY_KN) return true;
    return false;
  }

  // Stationary ↔ stationary (at-anchor ↔ in-port). Only notify if the
  // vessel actually moved to a new spot (e.g. weighed anchor and moored).
  if (isStationary(previousState) && isStationary(newState)) {
    if (distanceNm == null) return false;
    return distanceNm > LIVE_SAMPLE_THRESHOLDS.SAME_LOCATION_RADIUS_NM;
  }

  return true;
}

/**
 * Send a push notification when the crew's vessel transitions between states
 * (e.g. at-anchor → underway). Never throws — failures are logged.
 *
 * Copy is deliberately concise so it fits on a lock-screen: "M/Y Meridian is
 * now underway (was at anchor)". The `metadata` payload lets the mobile app
 * deep-link into the vessel's current-state page on tap.
 */
async function notifyCrewOfStateChange(args: {
  userId: string;
  vesselId: string;
  previousState: DailyStatus;
  newState: DailyStatus;
  placeName: string | null;
  speedKn: number | null;
}): Promise<void> {
  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('name')
    .eq('id', args.vesselId)
    .maybeSingle();
  const vesselName = (vessel?.name as string) || 'Your vessel';

  const nowLabel = HUMAN_STATE_LABELS[args.newState] ?? args.newState;
  const prevLabel = HUMAN_STATE_LABELS[args.previousState] ?? args.previousState;
  const speedPart =
    args.newState === 'underway' && args.speedKn != null && args.speedKn > 0
      ? ` at ${args.speedKn.toFixed(1)} kn`
      : '';
  const placePart = args.placeName ? ` near ${args.placeName}` : '';

  const title = 'Vessel state changed';
  const body = `${vesselName} is now ${nowLabel}${speedPart}${placePart} (was ${prevLabel}).`;

  console.log('[crew-ais-sync] notifying state change', {
    userId: args.userId,
    vesselId: args.vesselId,
    transition: `${args.previousState} → ${args.newState}`,
  });

  await sendUserNotification({
    userId: args.userId,
    title,
    body,
    kind: 'ais_state_change',
    metadata: {
      vesselId: args.vesselId,
      vesselName,
      previousState: args.previousState,
      newState: args.newState,
      speedKn: args.speedKn,
      placeName: args.placeName,
      // Deep-link hint for the mobile app.
      route: '/dashboard/current',
    },
  });
}

/** Human-readable labels for the daily-state enum. */
const HUMAN_STATE_LABELS: Record<DailyStatus, string> = {
  underway: 'underway',
  'at-anchor': 'at anchor',
  'in-port': 'moored',
  'in-yard': 'in yard',
  'on-leave': 'on leave',
};

/**
 * Load the crew user's daily_state_log for the day before `logDate` and, if
 * present, its final coordinates from the latest sample of that day. Used by
 * the analyzer to carry forward stationary states when the vessel hasn't
 * moved overnight.
 */
async function loadPreviousDayContext(
  userId: string,
  vesselId: string,
  logDate: string,
): Promise<AisAnalyzeOptions['previousDay']> {
  const yesterday = new Date(`${logDate}T00:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const yesterdayIso = yesterday.toISOString().slice(0, 10);

  const { data: log } = await supabaseAdmin
    .from('daily_state_logs')
    .select('state')
    .eq('user_id', userId)
    .eq('vessel_id', vesselId)
    .eq('date', yesterdayIso)
    .maybeSingle();

  if (!log) return null;

  const { data: lastSample } = await supabaseAdmin
    .from('crew_ais_state_samples')
    .select('lat, lon')
    .eq('user_id', userId)
    .eq('sample_date', yesterdayIso)
    .order('sampled_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return {
    state: log.state as DailyStatus,
    lastLatitude: (lastSample?.lat as number) ?? null,
    lastLongitude: (lastSample?.lon as number) ?? null,
  };
}

/**
 * Reverse-geocode the current position for `locationContext`. Best-effort:
 * on failure we return `null` and the analyzer will simply skip the
 * "populated area" heuristic (which is optional).
 */
async function loadLocationContext(
  lat: number | null,
  lon: number | null,
): Promise<AisAnalyzeOptions['locationContext']> {
  if (lat == null || lon == null) return null;
  try {
    const geo = await reverseGeocodeStructured(lat, lon);
    if (!geo) return null;
    return {
      endOfDayPlaceName: geo.label ?? null,
      endOfDayInPopulatedArea: geo.inPopulatedArea === true,
    };
  } catch (err) {
    console.warn('[crew-ais-sync] reverse geocode failed', err);
    return null;
  }
}

async function recordUserSyncError(
  userId: string,
  result: CrewAisSyncResult,
): Promise<CrewAisSyncResult> {
  await supabaseAdmin
    .from('users')
    .update({
      ais_live_last_sync_at: new Date().toISOString(),
      ais_live_last_sync_error: result.reason ?? null,
    })
    .eq('id', userId);
  return result;
}

/**
 * Run the crew AIS sync for every opted-in Premium/Professional crew user
 * who currently has an active vessel assignment on a vessel with an MMSI/IMO.
 *
 * Datalastic calls are deduplicated by vessel id — so 20 crew on M/Y Meridian
 * only cost one API call per cron pass.
 */
export async function syncAllEnabledCrewAis(): Promise<CrewAisSyncResult[]> {
  const candidates = await loadEligibleCrewCandidates();
  const results: CrewAisSyncResult[] = [];
  const positionCache: PositionCache = new Map();

  for (const candidate of candidates) {
    const cacheKey = candidate.vesselId;
    let aisSnapshot = positionCache.get(cacheKey);
    if (aisSnapshot === undefined) {
      try {
        // Vessel cron (same tick) owns due provider fetches. Crew reads cache only.
        aisSnapshot = await getVesselAIS(candidate.vesselId, {
          refreshIfStale: false,
          triggerSource: 'crew-cron',
        });
      } catch (err) {
        console.warn(
          '[crew-ais-cron] central AIS fetch failed for vessel',
          candidate.vesselId,
          err,
        );
        aisSnapshot = null;
      }
      positionCache.set(cacheKey, aisSnapshot);
    }

    if (!aisSnapshot?.rawPosition && aisSnapshot?.latitude == null) {
      results.push({
        ok: true,
        skipped: true,
        reason: 'No central AIS cache for vessel yet',
        userId: candidate.userId,
        vesselId: candidate.vesselId,
      });
      continue;
    }

    // Skip if we already sampled this vessel fix for this crew user.
    const { data: lastSample } = await supabaseAdmin
      .from('crew_ais_state_samples')
      .select('sampled_at')
      .eq('user_id', candidate.userId)
      .eq('vessel_id', candidate.vesselId)
      .order('sampled_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const vesselFetchedMs = Date.parse(aisSnapshot.fetchedAt);
    const lastSampleMs = lastSample?.sampled_at
      ? Date.parse(lastSample.sampled_at as string)
      : NaN;
    if (
      Number.isFinite(vesselFetchedMs) &&
      Number.isFinite(lastSampleMs) &&
      lastSampleMs >= vesselFetchedMs
    ) {
      results.push({
        ok: true,
        skipped: true,
        reason: 'Crew sample already recorded for current AIS fix',
        userId: candidate.userId,
        vesselId: candidate.vesselId,
      });
      continue;
    }

    results.push(
      await syncCrewStateFromAis(candidate, { position: aisSnapshot }),
    );
  }

  // Trim old samples (best-effort — don't fail the whole cron on error).
  try {
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - SAMPLE_RETENTION_DAYS);
    const cutoffDate = cutoff.toISOString().slice(0, 10);
    await supabaseAdmin
      .from('crew_ais_state_samples')
      .delete()
      .lt('sample_date', cutoffDate);
  } catch (err) {
    console.warn('[crew-ais-cron] sample retention cleanup failed', err);
  }

  return results;
}

/**
 * Load every opted-in crew user with an active `vessel_assignments` row whose
 * vessel has an MMSI or IMO. Uses admin queries so RLS doesn't hide anything.
 */
async function loadEligibleCrewCandidates(): Promise<CrewCandidate[]> {
  // 1. Users who have opted in and are on a paid crew tier.
  const { data: users, error: usersError } = await supabaseAdmin
    .from('users')
    .select(
      'id, role, subscription_tier, subscription_status, cancel_at_period_end, current_period_end',
    )
    .eq('ais_live_tracking_enabled', true)
    .in('role', ['crew', 'captain']);

  if (usersError) {
    console.error('[crew-ais-cron] user lookup failed', usersError);
    return [];
  }

  const eligibleUserIds: string[] = [];
  for (const u of users ?? []) {
    const tier = (u.subscription_tier as string | null | undefined)?.toLowerCase().trim() || 'free';
    if (VESSEL_MANAGED_FREE_TIERS.has(tier)) continue;
    if (!CREW_PREMIUM_PLUS_TIERS.has(tier)) continue;
    if (!hasActiveSubscription(u)) continue;
    eligibleUserIds.push(u.id as string);
  }

  if (eligibleUserIds.length === 0) return [];

  // 2. Active vessel assignment per user (end_date null or in the future).
  const todayIso = new Date().toISOString().slice(0, 10);
  const { data: assignments, error: assignErr } = await supabaseAdmin
    .from('vessel_assignments')
    .select('user_id, vessel_id, start_date, end_date')
    .in('user_id', eligibleUserIds)
    .or(`end_date.is.null,end_date.gte.${todayIso}`)
    .order('start_date', { ascending: false });

  if (assignErr) {
    console.error('[crew-ais-cron] assignments lookup failed', assignErr);
    return [];
  }

  const activeVesselByUser = new Map<string, string>();
  for (const row of assignments ?? []) {
    const uid = row.user_id as string;
    const vid = row.vessel_id as string;
    if (!activeVesselByUser.has(uid)) activeVesselByUser.set(uid, vid);
  }

  const vesselIds = Array.from(new Set(activeVesselByUser.values()));
  if (vesselIds.length === 0) return [];

  // 3. Vessel MMSI/IMO in one query.
  const { data: vessels, error: vesselErr } = await supabaseAdmin
    .from('vessels')
    .select('id, mmsi, imo')
    .in('id', vesselIds);

  if (vesselErr) {
    console.error('[crew-ais-cron] vessels lookup failed', vesselErr);
    return [];
  }

  const vesselById = new Map<string, { mmsi: string | null; imo: string | null }>();
  for (const v of vessels ?? []) {
    vesselById.set(v.id as string, {
      mmsi: (v.mmsi as string) || null,
      imo: (v.imo as string) || null,
    });
  }

  const out: CrewCandidate[] = [];
  for (const [userId, vesselId] of activeVesselByUser) {
    const v = vesselById.get(vesselId);
    if (!v) continue;
    if (!v.mmsi && !v.imo) continue;
    out.push({ userId, vesselId, mmsi: v.mmsi, imo: v.imo });
  }
  return out;
}

export function formatCrewAisSyncSummary(result: CrewAisSyncResult): string {
  if (result.ok && result.aggregatedState && result.logDate) {
    return `Set ${result.logDate} to ${result.aggregatedState} (${result.sampleCount ?? 0} samples)`;
  }
  if (result.skipped && result.reason) return result.reason;
  return result.reason || 'Crew AIS sync failed';
}

export type AlignCrewToVesselAisResult = {
  ok: boolean;
  logDate: string;
  state: DailyStatus | null;
  source:
    | 'daily_summary'
    | 'peer_crew'
    | 'vessel_manager'
    | 'vessel_status'
    | 'vessel_samples'
    | null;
  samplesSeeded: number;
  reason?: string;
};

/**
 * After an admin resume from leave, the crew member has no same-day samples
 * (leave sync cleared them) so a normal crew sync can pick the wrong day
 * state. Seed today's vessel AIS samples onto the crew account and write the
 * shared vessel day state other crew / the vessel summary already use.
 */
export async function alignCrewAisDayToSharedVesselState(args: {
  userId: string;
  vesselId: string;
  logDate?: string | null;
  /** Short tag in daily_state_logs notes (default: admin resume). */
  noteTag?: string | null;
}): Promise<AlignCrewToVesselAisResult> {
  const logDate = logDateForLiveAisSync(args.logDate);
  const { userId, vesselId } = args;
  const noteTag = (args.noteTag ?? 'admin resume').trim() || 'admin resume';

  // 1. Seed vessel samples → crew samples so later aggregations match peers.
  const { data: vesselSamples, error: vesselSampleErr } = await supabaseAdmin
    .from('vessel_ais_state_samples')
    .select(
      'sampled_at, ais_position_at, state, nav_status, speed_kn, lat, lon, raw_position',
    )
    .eq('vessel_id', vesselId)
    .eq('sample_date', logDate)
    .order('sampled_at', { ascending: true });

  if (vesselSampleErr) {
    console.warn(
      '[crew-ais-align] vessel sample load failed',
      vesselId,
      vesselSampleErr.message,
    );
  }

  let samplesSeeded = 0;
  for (const s of vesselSamples ?? []) {
    const { error: insertErr } = await supabaseAdmin
      .from('crew_ais_state_samples')
      .insert({
        user_id: userId,
        vessel_id: vesselId,
        sample_date: logDate,
        sampled_at: s.sampled_at,
        ais_position_at: s.ais_position_at ?? s.sampled_at,
        state: s.state,
        nav_status: s.nav_status ?? null,
        speed_kn: s.speed_kn ?? null,
        lat: s.lat ?? null,
        lon: s.lon ?? null,
        raw_position: s.raw_position ?? null,
      });
    if (!insertErr) {
      samplesSeeded += 1;
    } else if ((insertErr as { code?: string }).code !== '23505') {
      console.warn(
        '[crew-ais-align] crew sample seed failed',
        userId,
        insertErr.message,
      );
    }
  }

  // 2. Resolve the shared day state other consumers already track.
  let state: DailyStatus | null = null;
  let source: AlignCrewToVesselAisResult['source'] = null;

  try {
    const { getDailyAisSummary } = await import('@/lib/ais/daily-summary');
    const summary = await getDailyAisSummary(vesselId, logDate);
    if (summary?.qualifying_daily_state) {
      state = summary.qualifying_daily_state as DailyStatus;
      source = 'daily_summary';
    }
  } catch (err) {
    console.warn('[crew-ais-align] daily summary lookup failed', err);
  }

  if (!state) {
    const { data: peerLogs } = await supabaseAdmin
      .from('daily_state_logs')
      .select('user_id, state, notes')
      .eq('vessel_id', vesselId)
      .eq('date', logDate)
      .neq('user_id', userId)
      .neq('state', 'on-leave')
      .like('notes', '[AIS%')
      .limit(20);

    const peer = (peerLogs ?? []).find((row) => row.state);
    if (peer?.state) {
      state = peer.state as DailyStatus;
      source = 'peer_crew';
    }
  }

  if (!state) {
    const { data: vessel } = await supabaseAdmin
      .from('vessels')
      .select('vessel_manager_id')
      .eq('id', vesselId)
      .maybeSingle();
    const managerId = vessel?.vessel_manager_id as string | null;
    if (managerId) {
      const { data: managerLog } = await supabaseAdmin
        .from('daily_state_logs')
        .select('state, notes')
        .eq('user_id', managerId)
        .eq('vessel_id', vesselId)
        .eq('date', logDate)
        .maybeSingle();
      if (
        managerLog?.state &&
        managerLog.state !== 'on-leave' &&
        typeof managerLog.notes === 'string' &&
        managerLog.notes.startsWith('[AIS')
      ) {
        state = managerLog.state as DailyStatus;
        source = 'vessel_manager';
      }
    }
  }

  if (!state && (vesselSamples?.length ?? 0) > 0) {
    const asInput: CrewAisSample[] = (vesselSamples ?? []).map((s) => ({
      state: s.state as DailyStatus,
      sampledAt: s.sampled_at as string,
      navStatus: (s.nav_status as string) ?? null,
      speedKn: (s.speed_kn as number) ?? null,
      lat: (s.lat as number) ?? null,
      lon: (s.lon as number) ?? null,
      rawPosition: (s.raw_position as DatalasticVesselPosition) ?? null,
    }));
    const aggregate = aggregateCrewDailyState(asInput);
    state = aggregate.state;
    source = 'vessel_samples';
  }

  if (!state) {
    const { data: status } = await supabaseAdmin
      .from('vessel_ais_status')
      .select('seajourney_state')
      .eq('vessel_id', vesselId)
      .maybeSingle();
    if (status?.seajourney_state && status.seajourney_state !== 'on-leave') {
      state = status.seajourney_state as DailyStatus;
      source = 'vessel_status';
    }
  }

  if (!state) {
    return {
      ok: false,
      logDate,
      state: null,
      source: null,
      samplesSeeded,
      reason: 'No shared vessel AIS state available for today',
    };
  }

  const notes = [
    '[AIS auto]',
    `daily: ${state}`,
    `${noteTag} · aligned to vessel`,
    source ? `source: ${source}` : null,
    samplesSeeded > 0 ? `${samplesSeeded} vessel samples seeded` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const { error: upsertErr } = await supabaseAdmin.from('daily_state_logs').upsert(
    {
      user_id: userId,
      vessel_id: vesselId,
      date: logDate,
      state,
      ...(state === 'underway' ? { is_part_of_active_passage: false } : {}),
      notes,
    },
    { onConflict: 'user_id,vessel_id,date' },
  );

  if (upsertErr) {
    return {
      ok: false,
      logDate,
      state,
      source,
      samplesSeeded,
      reason: upsertErr.message,
    };
  }

  await supabaseAdmin
    .from('users')
    .update({
      ais_live_last_sync_at: new Date().toISOString(),
      ais_live_last_sync_error: null,
    })
    .eq('id', userId);

  return { ok: true, logDate, state, source, samplesSeeded };
}

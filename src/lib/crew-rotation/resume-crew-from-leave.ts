/**
 * Put a crew member back onboard after On Leave.
 *
 * - Always ends covering leave and marks the assignment onboard.
 * - If they were using AIS before leave (tracking on and/or recent samples)
 *   and still qualify on plan: resume AIS and align today to the shared
 *   vessel AIS day.
 * - Otherwise: restore the last non-leave daily state they logged on this
 *   vessel (e.g. at-anchor the day before leave).
 */

import {
  alignCrewAisDayToSharedVesselState,
  syncCrewStateFromAis,
} from '@/lib/ais/sync-crew-state-from-ais';
import { refreshVesselAisEntitlement } from '@/lib/ais/vessel-ais-entitlement';
import type { DailyStatus } from '@/lib/types';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  hasActiveSubscription,
  hasCrewAisLiveTrackingTier,
} from '@/supabase/database/subscription-helpers';

import {
  forceEndCrewLeaveForAisResume,
  isCrewEligibleForAisSeaService,
} from './onboard-leave-side-effects';

const ONBOARD_STATES = new Set<DailyStatus>([
  'underway',
  'at-anchor',
  'in-port',
  'in-yard',
]);

function todayIsoLocal(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export type ResumeCrewFromLeaveResult = {
  ok: true;
  userId: string;
  vesselId: string;
  todayIso: string;
  mode: 'ais' | 'previous_state';
  todayState: DailyStatus | null;
  previousState: DailyStatus | null;
  previousStateDate: string | null;
  trackingEnabled: boolean;
  trackingAlreadyOn: boolean;
  leaveForce: Awaited<ReturnType<typeof forceEndCrewLeaveForAisResume>>;
  aligned: Awaited<ReturnType<typeof alignCrewAisDayToSharedVesselState>> | null;
  sync: {
    ok: boolean;
    skipped?: boolean;
    reason?: string | null;
    aggregatedState?: string | null;
  } | null;
};

export async function loadLastOnboardDailyState(args: {
  userId: string;
  vesselId: string;
  beforeDate: string;
}): Promise<{ state: DailyStatus; date: string } | null> {
  const { data, error } = await supabaseAdmin
    .from('daily_state_logs')
    .select('state, date')
    .eq('user_id', args.userId)
    .eq('vessel_id', args.vesselId)
    .lt('date', args.beforeDate)
    .neq('state', 'on-leave')
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn('[resume-crew-from-leave] previous state lookup failed', error.message);
    return null;
  }
  const state = data?.state as string | undefined;
  if (!state || !ONBOARD_STATES.has(state as DailyStatus)) return null;
  return { state: state as DailyStatus, date: String(data!.date) };
}

async function crewWasUsingAisBeforeLeave(args: {
  userId: string;
  vesselId: string;
  trackingEnabled: boolean;
  beforeDate: string;
}): Promise<boolean> {
  if (args.trackingEnabled) return true;

  const { count, error } = await supabaseAdmin
    .from('crew_ais_state_samples')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', args.userId)
    .eq('vessel_id', args.vesselId)
    .lt('sample_date', args.beforeDate)
    .limit(1);

  if (error) {
    console.warn('[resume-crew-from-leave] sample probe failed', error.message);
    return false;
  }
  return (count ?? 0) > 0;
}

async function writeRestoredDailyState(args: {
  userId: string;
  vesselId: string;
  date: string;
  state: DailyStatus;
  previousDate: string | null;
}): Promise<void> {
  const notes = [
    'Back onboard',
    args.previousDate
      ? `restored from ${args.previousDate} (${args.state})`
      : `defaulted to ${args.state}`,
  ].join(' · ');

  const { error } = await supabaseAdmin.from('daily_state_logs').upsert(
    {
      user_id: args.userId,
      vessel_id: args.vesselId,
      date: args.date,
      state: args.state,
      ...(args.state === 'underway' ? { is_part_of_active_passage: false } : {}),
      notes,
    },
    { onConflict: 'user_id,vessel_id,date' },
  );

  if (error) {
    throw new Error(`Failed to restore daily state: ${error.message}`);
  }
}

/**
 * End leave and restore the crew member to an onboard day state.
 * `reEnableTracking` only applies when they qualify for the AIS path.
 */
export async function resumeCrewFromLeave(args: {
  userId: string;
  vesselId: string;
  /** Prefer local calendar "today" for crew UI; falls back to local. */
  asOfIso?: string;
  reEnableTracking?: boolean;
  /** Tag written into AIS align notes (default: crew back onboard). */
  alignNoteTag?: string;
}): Promise<ResumeCrewFromLeaveResult> {
  const todayIso = args.asOfIso ?? todayIsoLocal();
  const reEnableTracking = args.reEnableTracking !== false;
  const { userId, vesselId } = args;

  const { data: assignment, error: asgErr } = await supabaseAdmin
    .from('vessel_assignments')
    .select('id, onboard, end_date')
    .eq('user_id', userId)
    .eq('vessel_id', vesselId)
    .or(`end_date.is.null,end_date.gte.${todayIso}`)
    .order('start_date', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (asgErr) {
    throw new Error(`Assignment lookup failed: ${asgErr.message}`);
  }
  if (!assignment) {
    throw Object.assign(new Error('No active assignment for this crew on the vessel'), {
      status: 404,
    });
  }

  const { error: updateErr } = await supabaseAdmin
    .from('vessel_assignments')
    .update({
      onboard: true,
      onboard_override_until: null,
    })
    .eq('id', assignment.id);

  if (updateErr) {
    throw new Error(`Failed to mark onboard: ${updateErr.message}`);
  }

  const leaveForce = await forceEndCrewLeaveForAisResume({
    crewUserId: userId,
    vesselId,
    asOfIso: todayIso,
  });

  const previous = await loadLastOnboardDailyState({
    userId,
    vesselId,
    beforeDate: todayIso,
  });

  const { data: userRow, error: userErr } = await supabaseAdmin
    .from('users')
    .select(
      'id, role, subscription_tier, subscription_status, cancel_at_period_end, current_period_end, stripe_subscription_id, ais_live_tracking_enabled',
    )
    .eq('id', userId)
    .maybeSingle();

  if (userErr || !userRow) {
    throw new Error(userErr?.message || 'User lookup failed');
  }

  const trackingAlreadyOn = userRow.ais_live_tracking_enabled === true;
  const tierOk = hasCrewAisLiveTrackingTier(userRow) && hasActiveSubscription(userRow);
  const wasUsingAis = await crewWasUsingAisBeforeLeave({
    userId,
    vesselId,
    trackingEnabled: trackingAlreadyOn,
    beforeDate: todayIso,
  });
  const useAisPath = tierOk && wasUsingAis;

  let trackingEnabled = false;
  let aligned: Awaited<ReturnType<typeof alignCrewAisDayToSharedVesselState>> | null = null;
  let sync: ResumeCrewFromLeaveResult['sync'] = null;
  let todayState: DailyStatus | null = null;
  let mode: 'ais' | 'previous_state' = 'previous_state';

  if (useAisPath) {
    mode = 'ais';
    if (reEnableTracking && !trackingAlreadyOn) {
      const { error: trackErr } = await supabaseAdmin
        .from('users')
        .update({ ais_live_tracking_enabled: true })
        .eq('id', userId);
      if (!trackErr) trackingEnabled = true;
    }

    await refreshVesselAisEntitlement(vesselId);

    aligned = await alignCrewAisDayToSharedVesselState({
      userId,
      vesselId,
      logDate: todayIso,
      noteTag: args.alignNoteTag ?? 'crew back onboard',
    });

    if (aligned.ok && aligned.state) {
      todayState = aligned.state;
    }

    const eligibility = await isCrewEligibleForAisSeaService(
      userId,
      vesselId,
      todayIso,
    );

    const { data: vessel } = await supabaseAdmin
      .from('vessels')
      .select('id, mmsi, imo')
      .eq('id', vesselId)
      .maybeSingle();

    if (eligibility.eligible && vessel && (vessel.mmsi || vessel.imo)) {
      try {
        const syncResult = await syncCrewStateFromAis({
          userId,
          vesselId,
          mmsi: (vessel.mmsi as string) || null,
          imo: (vessel.imo as string) || null,
        });
        sync = {
          ok: syncResult.ok,
          skipped: syncResult.skipped ?? false,
          reason: syncResult.reason ?? null,
          aggregatedState: syncResult.aggregatedState ?? null,
        };
        if (syncResult.ok && syncResult.aggregatedState) {
          todayState = syncResult.aggregatedState as DailyStatus;
        }
      } catch (err) {
        console.warn('[resume-crew-from-leave] crew sync failed', userId, err);
      }

      if (aligned.ok && aligned.state) {
        aligned = await alignCrewAisDayToSharedVesselState({
          userId,
          vesselId,
          logDate: todayIso,
          noteTag: args.alignNoteTag ?? 'crew back onboard',
        });
        if (aligned.ok && aligned.state) todayState = aligned.state;
      }
    }

    // AIS path with no shared vessel day yet → fall back to previous personal state.
    if (!todayState) {
      const fallback = previous?.state ?? 'at-anchor';
      await writeRestoredDailyState({
        userId,
        vesselId,
        date: todayIso,
        state: fallback,
        previousDate: previous?.date ?? null,
      });
      todayState = fallback;
      mode = 'previous_state';
    }
  } else {
    const restored = previous?.state ?? 'at-anchor';
    await writeRestoredDailyState({
      userId,
      vesselId,
      date: todayIso,
      state: restored,
      previousDate: previous?.date ?? null,
    });
    todayState = restored;
    void refreshVesselAisEntitlement(vesselId);
  }

  const { data: todayLog } = await supabaseAdmin
    .from('daily_state_logs')
    .select('state')
    .eq('user_id', userId)
    .eq('vessel_id', vesselId)
    .eq('date', todayIso)
    .maybeSingle();

  return {
    ok: true,
    userId,
    vesselId,
    todayIso,
    mode,
    todayState: (todayLog?.state as DailyStatus | null) ?? todayState,
    previousState: previous?.state ?? null,
    previousStateDate: previous?.date ?? null,
    trackingEnabled,
    trackingAlreadyOn: trackingAlreadyOn || trackingEnabled,
    leaveForce,
    aligned,
    sync,
  };
}

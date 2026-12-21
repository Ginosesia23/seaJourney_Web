import { addDays } from 'date-fns';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  VESSEL_PLUS_TIER,
  VESSEL_STANDARD_TIER,
  VESSEL_TRIAL_DAYS,
  type VesselSaleTier,
} from '@/lib/vessel-plans';
import { refreshVesselAisEntitlement } from '@/lib/ais/vessel-ais-entitlement';

export type VesselTrialRow = {
  id: string;
  vessel_manager_id: string | null;
  vessel_trial_started_at: string | null;
  vessel_trial_ends_at: string | null;
  vessel_trial_tier: string | null;
  vessel_trial_consumed: boolean;
  vessel_first_paid_at: string | null;
  vessel_history_unlocked: boolean;
  ais_tracking_enabled: boolean;
};

export function isVesselSaleTier(tier: string): tier is VesselSaleTier {
  return tier === VESSEL_STANDARD_TIER || tier === VESSEL_PLUS_TIER;
}

/** Vessel has a fully approved claim request (verified claim). */
export async function vesselHasVerifiedClaim(vesselId: string): Promise<boolean> {
  const { count, error } = await supabaseAdmin
    .from('vessel_claim_requests')
    .select('id', { count: 'exact', head: true })
    .eq('vessel_id', vesselId)
    .eq('status', 'approved');
  if (error) throw new Error(error.message);
  return (count || 0) > 0;
}

export async function getVesselTrialState(vesselId: string): Promise<VesselTrialRow | null> {
  const { data, error } = await supabaseAdmin
    .from('vessels')
    .select(
      'id, vessel_manager_id, vessel_trial_started_at, vessel_trial_ends_at, vessel_trial_tier, vessel_trial_consumed, vessel_first_paid_at, vessel_history_unlocked, ais_tracking_enabled',
    )
    .eq('id', vesselId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as VesselTrialRow | null) ?? null;
}

export function isVesselInActiveDbTrial(vessel: VesselTrialRow | null | undefined): boolean {
  if (!vessel?.vessel_trial_ends_at || !vessel.vessel_trial_started_at) return false;
  return new Date(vessel.vessel_trial_ends_at).getTime() > Date.now();
}

/** History import allowed only when unlocked via successful paid invoice. */
export function vesselAllowsAisHistoryImport(
  vessel: Pick<VesselTrialRow, 'vessel_history_unlocked' | 'vessel_first_paid_at'> | null | undefined,
): boolean {
  if (!vessel) return false;
  return Boolean(vessel.vessel_history_unlocked && vessel.vessel_first_paid_at);
}

export async function startVesselDbTrial(opts: {
  vesselId: string;
  managerUserId: string;
  tier: VesselSaleTier;
}): Promise<{ ok: true; endsAt: string } | { ok: false; error: string }> {
  const vessel = await getVesselTrialState(opts.vesselId);
  if (!vessel) return { ok: false, error: 'Vessel not found' };
  if (vessel.vessel_manager_id && vessel.vessel_manager_id !== opts.managerUserId) {
    return { ok: false, error: 'Only the vessel manager can start a trial' };
  }
  if (vessel.vessel_trial_consumed) {
    return { ok: false, error: 'This vessel has already used its free trial' };
  }
  const verified = await vesselHasVerifiedClaim(opts.vesselId);
  if (!verified) {
    return {
      ok: false,
      error: 'Trial starts only after the vessel claim is verified',
    };
  }

  const started = new Date();
  const ends = addDays(started, VESSEL_TRIAL_DAYS);

  const { error: vErr } = await supabaseAdmin
    .from('vessels')
    .update({
      vessel_trial_started_at: started.toISOString(),
      vessel_trial_ends_at: ends.toISOString(),
      vessel_trial_tier: opts.tier,
      vessel_trial_consumed: true,
      ais_tracking_enabled: true,
    })
    .eq('id', opts.vesselId);
  if (vErr) return { ok: false, error: vErr.message };

  const { error: uErr } = await supabaseAdmin
    .from('users')
    .update({
      subscription_tier: opts.tier,
      subscription_status: 'active',
      current_period_end: ends.toISOString(),
      cancel_at_period_end: true,
      // Explicitly no Stripe until they convert
    })
    .eq('id', opts.managerUserId);
  if (uErr) return { ok: false, error: uErr.message };

  try {
    await refreshVesselAisEntitlement(opts.vesselId);
  } catch (e) {
    console.warn('[vessel-trial] AIS entitlement refresh failed', e);
  }

  return { ok: true, endsAt: ends.toISOString() };
}

/** After successful paid invoice: unlock history. */
export async function markVesselFirstSuccessfulPayment(opts: {
  managerUserId: string;
  paidAt: Date;
}): Promise<void> {
  const { data: vessels } = await supabaseAdmin
    .from('vessels')
    .select('id, vessel_first_paid_at, vessel_history_unlocked')
    .eq('vessel_manager_id', opts.managerUserId);

  for (const v of vessels || []) {
    const patch: Record<string, unknown> = {
      vessel_history_unlocked: true,
    };
    if (!v.vessel_first_paid_at) {
      patch.vessel_first_paid_at = opts.paidAt.toISOString();
    }
    await supabaseAdmin.from('vessels').update(patch).eq('id', v.id);
  }
}

/** After refund of paid invoices: re-block history if no successful payment remains. */
export async function reblockVesselHistoryIfNoPaidInvoice(opts: {
  managerUserId: string;
}): Promise<void> {
  // Conservative: if manager has no active Stripe subscription, lock history again.
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('stripe_subscription_id, subscription_status')
    .eq('id', opts.managerUserId)
    .maybeSingle();

  const hasLiveSub = Boolean(
    user?.stripe_subscription_id &&
      ['active', 'trialing', 'past_due'].includes(
        String(user.subscription_status || '').toLowerCase(),
      ),
  );

  if (hasLiveSub) return;

  await supabaseAdmin
    .from('vessels')
    .update({ vessel_history_unlocked: false })
    .eq('vessel_manager_id', opts.managerUserId);
}

/** Pause AIS fetch for vessels whose unpaid trial has ended. */
export async function pauseExpiredUnpaidVesselTrials(): Promise<{ paused: number }> {
  const nowIso = new Date().toISOString();
  const { data: vessels, error } = await supabaseAdmin
    .from('vessels')
    .select('id, vessel_manager_id, vessel_trial_ends_at, ais_tracking_enabled')
    .eq('vessel_trial_consumed', true)
    .lt('vessel_trial_ends_at', nowIso)
    .eq('ais_tracking_enabled', true)
    .limit(200);

  if (error) {
    console.error('[vessel-trial] pause query', error);
    return { paused: 0 };
  }

  let paused = 0;
  for (const v of vessels || []) {
    if (!v.vessel_manager_id) continue;
    const { data: manager } = await supabaseAdmin
      .from('users')
      .select('stripe_subscription_id')
      .eq('id', v.vessel_manager_id)
      .maybeSingle();
    if (manager?.stripe_subscription_id) continue;

    await supabaseAdmin
      .from('vessels')
      .update({ ais_tracking_enabled: false })
      .eq('id', v.id);

    await supabaseAdmin
      .from('users')
      .update({ subscription_status: 'inactive' })
      .eq('id', v.vessel_manager_id)
      .is('stripe_subscription_id', null);

    try {
      await refreshVesselAisEntitlement(v.id as string);
    } catch {
      /* ignore */
    }
    paused += 1;
  }

  return { paused };
}

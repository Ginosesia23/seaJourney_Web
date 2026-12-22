import type Stripe from 'stripe';
import { distinctCrew, nextSeatAnniversary } from './vessel-seat-period';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { stripe } from '@/lib/stripe';
import { canonicalizeVesselTier } from '@/supabase/database/subscription-helpers';
import { VESSEL_PLANS_THAT_PAUSE_CREW_BILLING } from '@/lib/vessel-crew-plan-constants';
import {
  VESSEL_PLUS_SEAT_TIER,
  VESSEL_PLUS_TIER,
  VESSEL_STANDARD_SEAT_TIER,
  VESSEL_STANDARD_TIER,
  isVesselPlusTier,
  seatTierForVesselTier,
  vesselMonthlyTotalGbp,
} from '@/lib/vessel-plans';
import { coverageApprovalCoversStay } from '@/lib/vessel-stay-approval';

export type VesselSeatAssignment = {
  id: string;
  userId: string;
  email: string | null;
  name: string;
  grandfather: boolean;
  billable: boolean;
  seatBillingApproved: boolean;
  coverageApproved: boolean;
  plusPremium: boolean;
  startDate: string | null;
};

export async function listVesselSeatAssignments(vesselId: string): Promise<VesselSeatAssignment[]> {
  const { data: assignments, error } = await supabaseAdmin
    .from('vessel_assignments')
    .select('id, user_id, start_date, created_at, grandfather_crew_boost, plus_premium_included, seat_billing_approved')
    .eq('vessel_id', vesselId)
    .is('end_date', null)
    .order('start_date', { ascending: true });

  if (error) throw new Error(error.message);

  const userIds = (assignments || []).map((a) => a.user_id as string);
  const vesselAccounts = new Set<string>();
  const usersById = new Map<
    string,
    { email: string | null; first: string | null; last: string | null }
  >();
  if (userIds.length > 0) {
    const { data: users, error: userError } = await supabaseAdmin
      .from('users')
      .select('id, email, first_name, last_name, role')
      .in('id', userIds);
    if (userError) throw userError;
    if (users.length !== new Set(userIds).size) throw new Error('Incomplete crew lookup');
    for (const u of users) {
      if (u.role === 'vessel') vesselAccounts.add(u.id);
      usersById.set(u.id as string, {
        email: (u.email as string | null) ?? null,
        first: (u.first_name as string | null) ?? null,
        last: (u.last_name as string | null) ?? null,
      });
    }
  }

  const coverageRequired = await vesselSeatRequiresCoverage(vesselId);
  const coverageByCrew = new Map<
    string,
    {
      status: string | null;
      reviewed_at: string | null;
      updated_at: string | null;
      created_at: string | null;
    }
  >();
  if (userIds.length > 0) {
    const { data: coverageRows, error: coverageError } = await supabaseAdmin
      .from('vessel_plan_coverage_requests')
      .select('crew_user_id, status, reviewed_at, updated_at, created_at')
      .eq('vessel_id', vesselId)
      .in('crew_user_id', userIds);
    if (coverageError) throw new Error(coverageError.message);
    for (const row of coverageRows || []) {
      coverageByCrew.set(row.crew_user_id as string, {
        status: (row.status as string | null) ?? null,
        reviewed_at: (row.reviewed_at as string | null) ?? null,
        updated_at: (row.updated_at as string | null) ?? null,
        created_at: (row.created_at as string | null) ?? null,
      });
    }
  }

  return distinctCrew(assignments || [], vesselAccounts).map((a) => {
    const u = usersById.get(a.user_id as string);
    const grandfather = Boolean(a.grandfather_crew_boost);
    const seatBillingApproved = Boolean(a.seat_billing_approved);
    const coverage = coverageByCrew.get(a.user_id as string);
    const coverageApproved = coverageApprovalCoversStay({
      status: coverage?.status,
      reviewedAt: coverage?.reviewed_at,
      updatedAt: coverage?.updated_at,
      createdAt: coverage?.created_at,
      stayCreatedAt: (a.created_at as string | null) ?? null,
    });
    return {
      id: a.id as string,
      userId: a.user_id as string,
      email: u?.email ?? null,
      name: [u?.first, u?.last].filter(Boolean).join(' ') || u?.email || '—',
      grandfather,
      seatBillingApproved,
      coverageApproved,
      // Paid seats start only after the vessel approves the crew member.
      billable:
        seatBillingApproved && (!coverageRequired || coverageApproved),
      plusPremium: Boolean(a.plus_premium_included) || grandfather,
      startDate: (a.start_date as string | null) ?? null,
    };
  });
}

async function vesselSeatRequiresCoverage(vesselId: string): Promise<boolean> {
  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('vessel_manager_id')
    .eq('id', vesselId)
    .maybeSingle();
  const managerId = (vessel?.vessel_manager_id as string | null) || null;
  if (!managerId) return false;
  const { data: manager } = await supabaseAdmin
    .from('users')
    .select('subscription_tier, subscription_status')
    .eq('id', managerId)
    .maybeSingle();
  const status = (manager?.subscription_status || '').toLowerCase();
  if (status !== 'active' && status !== 'trialing') return false;
  return VESSEL_PLANS_THAT_PAUSE_CREW_BILLING.has(
    canonicalizeVesselTier(manager?.subscription_tier),
  );
}

/** Approved crew seats that will be billed on the next seat cycle. */
export async function countBillableSeats(vesselId: string): Promise<number> {
  const seats = await listVesselSeatAssignments(vesselId);
  return seats.filter((s) => s.billable).length;
}

export async function approveVesselSeatBilling(opts: {
  vesselId: string;
  crewUserId: string;
  actorUserId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: assignment, error } = await supabaseAdmin
    .from('vessel_assignments')
    .select('id, user_id')
    .eq('vessel_id', opts.vesselId)
    .eq('user_id', opts.crewUserId)
    .is('end_date', null)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!assignment) return { ok: false, error: 'Crew member is not assigned to this vessel' };

  const { data: crew } = await supabaseAdmin
    .from('users')
    .select('id, role')
    .eq('id', opts.crewUserId)
    .maybeSingle();
  if (!crew || crew.role === 'vessel') {
    return { ok: false, error: 'Only crew assignments can take a paid seat' };
  }

  const manager = await supabaseAdmin
    .from('vessels')
    .select('vessel_manager_id')
    .eq('id', opts.vesselId)
    .maybeSingle();
  let plusPremiumIncluded = false;
  if (manager.data?.vessel_manager_id) {
    const { data: managerUser } = await supabaseAdmin
      .from('users')
      .select('subscription_tier')
      .eq('id', manager.data.vessel_manager_id)
      .maybeSingle();
    plusPremiumIncluded = shouldIncludePlusPremiumOnNewAssignment(
      managerUser?.subscription_tier,
    );
  }

  const { error: updateError } = await supabaseAdmin
    .from('vessel_assignments')
    .update({
      seat_billing_approved: true,
      grandfather_crew_boost: false,
      plus_premium_included: plusPremiumIncluded,
    })
    .eq('id', assignment.id);
  if (updateError) return { ok: false, error: updateError.message };

  const { approveVesselPlanCoverageForInvite } = await import('@/lib/vessel-plan-coverage');
  await approveVesselPlanCoverageForInvite({
    crewUserId: opts.crewUserId,
    vesselId: opts.vesselId,
    reviewedBy: opts.actorUserId,
    notes: 'Approved from the vessel crew page',
  });

  const { reconcileCrewPersonalPlanForUser } = await import(
    '@/lib/crew-personal-plan-on-vessel'
  );
  await reconcileCrewPersonalPlanForUser(opts.crewUserId);

  const { ensureApprovedCrewVesselAccess } = await import(
    '@/lib/vessel-crew-access.server'
  );
  await ensureApprovedCrewVesselAccess(opts.crewUserId, opts.vesselId);

  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('vessel_manager_id')
    .eq('id', opts.vesselId)
    .maybeSingle();
  if (vessel?.vessel_manager_id) {
    await syncVesselSeatQuantityForManager({
      managerUserId: vessel.vessel_manager_id as string,
      vesselId: opts.vesselId,
      actorUserId: opts.actorUserId,
      reason: 'crew_seat_approved',
    });
  }

  return { ok: true };
}

export async function logVesselSeatChange(opts: {
  vesselId: string;
  actorUserId?: string | null;
  previousCount: number;
  nextCount: number;
  reason: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await supabaseAdmin.from('vessel_seat_audit_log').insert({
      vessel_id: opts.vesselId,
      actor_user_id: opts.actorUserId || null,
      previous_count: opts.previousCount,
      next_count: opts.nextCount,
      reason: opts.reason,
      details: opts.details || {},
    });
  } catch (e) {
    console.warn('[vessel-seats] audit log insert failed (table may be missing)', e);
  }
}

/**
 * Find active monthly seat price on the vessel Stripe product by metadata.tier.
 */
export async function findVesselSeatPriceId(
  seatTier: typeof VESSEL_STANDARD_SEAT_TIER | typeof VESSEL_PLUS_SEAT_TIER,
): Promise<string | null> {
  const productId = process.env.STRIPE_VESSEL_SUBSCRIPTION_PRODUCT_ID;
  if (!productId) return null;

  const prices = await stripe.prices.list({
    product: productId,
    active: true,
    limit: 50,
  });

  const match = prices.data.find((p) => {
    const tier = (p.metadata?.tier || p.metadata?.price_tier || '').toLowerCase();
    return (
      tier === seatTier &&
      p.currency === 'gbp' &&
      p.recurring?.interval === 'month' &&
      p.recurring.interval_count === 1
    );
  });
  return match?.id ?? null;
}

/** Stage the next monthly invoice. Checkout itself still excludes currently included seats. */
export async function syncVesselSeatQuantityForManager(opts: {
  managerUserId: string;
  vesselId: string;
  actorUserId?: string | null;
  reason: string;
}): Promise<{ ok: boolean; quantity?: number; error?: string }> {
  try {
    const { data: manager, error } = await supabaseAdmin
      .from('users')
      .select('id, role, stripe_subscription_id, subscription_tier, active_vessel_id, is_testing')
      .eq('id', opts.managerUserId)
      .single();
    if (error) throw error;
    if (!manager.stripe_subscription_id) return { ok: true };
    const { data: vessel, error: vesselError } = await supabaseAdmin
      .from('vessels')
      .select('id')
      .eq('id', opts.vesselId)
      .eq('vessel_manager_id', manager.id)
      .single();
    if (vesselError || !vessel || manager.role !== 'vessel')
      return { ok: false, error: 'manager_mismatch' };
    const base = await stripe.subscriptions.retrieve(manager.stripe_subscription_id);
    if (
      (base.metadata.vesselId || manager.active_vessel_id) !== vessel.id ||
      (base.metadata.userId && base.metadata.userId !== manager.id) ||
      base.metadata.vesselSeat === '1' ||
      (base.livemode && manager.is_testing)
    ) {
      return { ok: false, error: 'subscription_mismatch' };
    }
    if (!['active', 'trialing'].includes(base.status) || base.pause_collection) return { ok: true };
    const tier = canonicalizeVesselTier(manager.subscription_tier);
    const seatTier = seatTierForVesselTier(tier);
    if (!seatTier) return { ok: false, error: 'not_a_vessel_sale_tier' };
    const basePrice = base.items.data.find(
      (i) =>
        i.price.product === process.env.STRIPE_VESSEL_SUBSCRIPTION_PRODUCT_ID?.trim() &&
        ![VESSEL_PLUS_SEAT_TIER, VESSEL_STANDARD_SEAT_TIER].includes(
          (i.price.metadata.tier || i.price.metadata.price_tier) as typeof seatTier,
        ),
    )?.price;
    if (!basePrice || basePrice.currency !== 'gbp')
      return { ok: false, error: 'vessel_product_mismatch' };
    const priceTier = seatTierForVesselTier(
      basePrice.metadata.tier || basePrice.metadata.price_tier,
    );
    if (priceTier && priceTier !== seatTier) return { ok: false, error: 'vessel_tier_mismatch' };
    const annual = base.items.data.some((i) => i.price.recurring?.interval === 'year');
    const crew = (await listVesselSeatAssignments(vessel.id)).filter(
      (c) => c.userId !== manager.id,
    );
    const quantity = crew.filter((c) => c.billable).length;
    let sub: Stripe.Subscription | null = base;
    if (annual) {
      const { findVesselSeatSubscription } = await import('@/lib/vessel-annual-billing');
      sub = await findVesselSeatSubscription(base.customer as string, base.id);
    }

    const item = sub?.items.data.find((i) => {
      const t = i.price.metadata.tier || i.price.metadata.price_tier;
      return t === VESSEL_PLUS_SEAT_TIER || t === VESSEL_STANDARD_SEAT_TIER;
    });
    const previous = item?.quantity ?? 0;
    const included = crew.some((c) => c.grandfather);
    const until = Number(item?.metadata.includedUntil || 0);
    if (included && until && sub && sub.current_period_start >= until && sub.status === 'active') {
      // Only expire the introductory coverage after its own seat cycle has rolled over.
      const { error: expireError } = await supabaseAdmin
        .from('vessel_assignments')
        .update({
          grandfather_crew_boost: false,
          plus_premium_included: seatTier === VESSEL_PLUS_SEAT_TIER,
        })
        .eq('vessel_id', vessel.id)
        .is('end_date', null)
        .eq('grandfather_crew_boost', true)
        .in(
          'user_id',
          crew.filter((c) => c.grandfather).map((c) => c.userId),
        );
      if (expireError) throw expireError;
    }

    if (annual && sub && !item) throw new Error('Unrecognised seat subscription');
    const ending = !!(base.cancel_at_period_end || base.cancel_at);
    if (annual && sub) {
      // Annual base cancellations retain monthly coverage up to the base end.
      const cancelAt = ending ? base.cancel_at || base.current_period_end : null;
      if (!quantity && !sub.cancel_at_period_end) {
        await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true });
      } else if (quantity && cancelAt && sub.cancel_at !== cancelAt) {
        await stripe.subscriptions.update(sub.id, {
          cancel_at: cancelAt,
          proration_behavior: 'none',
        });
      } else if (quantity && !ending && sub.cancel_at_period_end) {
        await stripe.subscriptions.update(sub.id, { cancel_at_period_end: false });
      }
    }
    if (
      ending &&
      (!annual || !sub || (base.cancel_at || base.current_period_end) <= sub.current_period_end)
    )
      return { ok: true };
    if (!quantity) {
      if (item && !annual)
        await stripe.subscriptionItems.del(item.id, { proration_behavior: 'none' });
    } else {
      const changePrice =
        !item || (item.price.metadata.tier || item.price.metadata.price_tier) !== seatTier;
      const price = changePrice ? await findVesselSeatPriceId(seatTier) : item.price.id;
      if (!price) throw new Error('seat_price_missing');
      const next =
        sub?.current_period_end ??
        nextSeatAnniversary(base.billing_cycle_anchor, Math.floor(Date.now() / 1000));
      const metadata = included && !until ? { includedUntil: String(next) } : undefined;
      if (!sub) {
        // Annual base with no seat subscription yet. No seat invoice is due today.
        const pm =
          typeof base.default_payment_method === 'string'
            ? base.default_payment_method
            : base.default_payment_method?.id;
        await stripe.subscriptions.create(
          {
            customer: base.customer as string,
            items: [{ price, quantity, metadata }],
            billing_cycle_anchor: next,
            proration_behavior: 'none',
            ...(pm ? { default_payment_method: pm } : {}),
            metadata: {
              userId: manager.id,
              tier: seatTier,
              vesselSeat: '1',
              baseSubscriptionId: base.id,
              vesselId: vessel.id,
            },
          },
          { idempotencyKey: 'vessel-seats-' + base.id + '-' + next },
        );
      } else if (!item) {
        await stripe.subscriptionItems.create(
          { subscription: sub.id, price, quantity, metadata, proration_behavior: 'none' },
          {
            idempotencyKey:
              'vessel-seats-' + sub.id + '-' + next + '-' + Math.floor(Date.now() / 60),
          },
        );
      } else if (previous !== quantity || changePrice || metadata) {
        await stripe.subscriptionItems.update(item.id, {
          price,
          quantity,
          metadata,
          proration_behavior: 'none',
        });
      }
    }
    if (previous !== quantity)
      await logVesselSeatChange({
        vesselId: vessel.id,
        actorUserId: opts.actorUserId,
        previousCount: previous,
        nextCount: quantity,
        reason: opts.reason,
      });
    return { ok: true, quantity };
  } catch (error) {
    console.error('[vessel-seats] sync failed', error);
    return { ok: false, error: error instanceof Error ? error.message : 'sync_failed' };
  }
}

export function estimateMonthlyTotalForManagerTier(
  managerTier: string | null | undefined,
  billableSeats: number,
): number | null {
  const t = canonicalizeVesselTier(managerTier);
  if (t === VESSEL_PLUS_TIER) {
    return vesselMonthlyTotalGbp(VESSEL_PLUS_TIER, billableSeats);
  }
  if (t === VESSEL_STANDARD_TIER) {
    return vesselMonthlyTotalGbp(VESSEL_STANDARD_TIER, billableSeats);
  }
  return null;
}

/** New assignments: Plus always includes Premium; Standard never (crew keep own plans). */
export function shouldIncludePlusPremiumOnNewAssignment(
  managerTier: string | null | undefined,
): boolean {
  return isVesselPlusTier(canonicalizeVesselTier(managerTier));
}

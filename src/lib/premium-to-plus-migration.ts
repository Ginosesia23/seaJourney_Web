/**
 * Move legacy Vessel Premium (`vessel_basic`) onto SeaJourney Plus at the next
 * billing date, then email the vessel manager before the price changes.
 */

import type Stripe from 'stripe';
import { stripe } from '@/lib/stripe';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { findVesselSeatSubscription } from '@/lib/vessel-annual-billing';
import { findVesselSeatPriceId } from '@/lib/vessel-seats';
import { sendPremiumToPlusMigrationEmail } from '@/lib/subscription-emails';
import { VESSEL_PLUS_SEAT_TIER, VESSEL_PLUS_TIER } from '@/lib/vessel-plans';

const SOURCE_TIER = 'vessel_basic';
const MIGRATABLE_STATUSES = new Set(['active', 'trialing', 'past_due']);

export function premiumToPlusSkipReason(candidate: {
  status: string;
  cancelAtPeriodEnd: boolean;
  pendingTier: string | null;
}): string | null {
  if (!MIGRATABLE_STATUSES.has(candidate.status)) {
    return `status_${candidate.status || 'unknown'}`;
  }
  if (candidate.cancelAtPeriodEnd) return 'cancels_at_period_end';
  if (candidate.pendingTier === VESSEL_PLUS_TIER) return 'already_scheduled';
  return null;
}

export type PremiumToPlusCandidate = {
  userId: string;
  email: string | null;
  firstName: string | null;
  status: string;
  stripeSubscriptionId: string | null;
  stripeCustomerId: string | null;
  cancelAtPeriodEnd: boolean;
  pendingTier: string | null;
  isTesting: boolean;
  currentPeriodEnd: string | null;
};

export type PremiumToPlusResult = {
  userId: string;
  email: string | null;
  action: 'scheduled' | 'converted' | 'skipped' | 'failed';
  reason?: string;
  effectiveAt?: string | null;
  emailed?: boolean;
  currentAmountGbp?: number | null;
  nextAmountGbp?: number | null;
  interval?: 'month' | 'year' | null;
};

function priceTier(price: Stripe.Price): string {
  return (price.metadata?.tier || price.metadata?.price_tier || price.nickname || '')
    .toString()
    .toLowerCase()
    .trim();
}

function isSeatPrice(price: Stripe.Price): boolean {
  return priceTier(price).endsWith('_seat');
}

function gbp(amount: number | null | undefined): number | null {
  return amount == null ? null : Math.round(amount) / 100;
}

async function findPlusBasePrice(interval: 'month' | 'year'): Promise<Stripe.Price | null> {
  const productId = (process.env.STRIPE_VESSEL_SUBSCRIPTION_PRODUCT_ID || '').trim();
  if (!productId) return null;
  const prices = await stripe.prices.list({
    product: productId,
    active: true,
    limit: 100,
  });
  return (
    prices.data.find((price) => {
      const tier = priceTier(price);
      return (
        tier === VESSEL_PLUS_TIER &&
        price.currency === 'gbp' &&
        price.recurring?.interval === interval &&
        (price.recurring.interval_count ?? 1) === 1
      );
    }) ?? null
  );
}

function planItem(sub: Stripe.Subscription): Stripe.SubscriptionItem | null {
  return (
    sub.items.data.find((item) => !isSeatPrice(item.price)) ||
    sub.items.data[0] ||
    null
  );
}

async function scheduleSubscriptionItemsAtPeriodEnd(
  subscription: Stripe.Subscription,
  nextItems: Array<{ price: string; quantity: number }>,
): Promise<number> {
  const currentPeriodEnd = subscription.current_period_end;
  const scheduleId =
    typeof subscription.schedule === 'string'
      ? subscription.schedule
      : subscription.schedule?.id ||
        (await stripe.subscriptionSchedules.create({ from_subscription: subscription.id })).id;

  const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
  const currentPhase = schedule.phases[0];
  if (!currentPhase) throw new Error('Stripe schedule has no current phase');

  const currentItems = subscription.items.data.map((item) => ({
    price: item.price.id,
    quantity: item.quantity ?? 1,
  }));

  await stripe.subscriptionSchedules.update(scheduleId, {
    end_behavior: 'release',
    phases: [
      {
        start_date: currentPhase.start_date,
        end_date: currentPeriodEnd,
        items: currentItems,
      },
      {
        start_date: currentPeriodEnd,
        items: nextItems,
      },
    ],
  });

  return currentPeriodEnd;
}

export async function listPremiumToPlusCandidates(opts?: {
  includeTesting?: boolean;
}): Promise<PremiumToPlusCandidate[]> {
  const { data, error } = await supabaseAdmin
    .from('users')
    .select(
      'id, email, first_name, role, subscription_tier, subscription_status, stripe_subscription_id, stripe_customer_id, cancel_at_period_end, pending_subscription_tier, is_testing, current_period_end',
    )
    .eq('role', 'vessel')
    .eq('subscription_tier', SOURCE_TIER);

  if (error) throw new Error(error.message);

  return (data || [])
    .filter((row) => opts?.includeTesting || row.is_testing !== true)
    .map((row) => ({
      userId: row.id as string,
      email: (row.email as string | null) ?? null,
      firstName: (row.first_name as string | null) ?? null,
      status: String(row.subscription_status || '').toLowerCase(),
      stripeSubscriptionId: (row.stripe_subscription_id as string | null) ?? null,
      stripeCustomerId: (row.stripe_customer_id as string | null) ?? null,
      cancelAtPeriodEnd: row.cancel_at_period_end === true,
      pendingTier: (row.pending_subscription_tier as string | null) ?? null,
      isTesting: row.is_testing === true,
      currentPeriodEnd: (row.current_period_end as string | null) ?? null,
    }));
}

async function migrateOne(
  candidate: PremiumToPlusCandidate,
  dryRun: boolean,
): Promise<PremiumToPlusResult> {
  const base = {
    userId: candidate.userId,
    email: candidate.email,
  };

  const skip = premiumToPlusSkipReason(candidate);
  if (skip) return { ...base, action: 'skipped', reason: skip };

  if (!candidate.stripeSubscriptionId) {
    if (dryRun) {
      return {
        ...base,
        action: 'converted',
        reason: 'complimentary_no_stripe',
        effectiveAt: new Date().toISOString(),
      };
    }
    const { error } = await supabaseAdmin
      .from('users')
      .update({
        subscription_tier: VESSEL_PLUS_TIER,
        pending_subscription_tier: null,
        pending_change_effective_at: null,
      })
      .eq('id', candidate.userId);
    if (error) return { ...base, action: 'failed', reason: error.message };

    let emailed = false;
    if (candidate.email) {
      const sent = await sendPremiumToPlusMigrationEmail({
        toEmail: candidate.email,
        firstName: candidate.firstName,
        effectiveDate: new Date().toISOString(),
        complimentary: true,
      });
      emailed = sent.success;
    }
    return {
      ...base,
      action: 'converted',
      reason: 'complimentary_no_stripe',
      effectiveAt: new Date().toISOString(),
      emailed,
    };
  }

  const subscription = await stripe.subscriptions.retrieve(candidate.stripeSubscriptionId, {
    expand: ['items.data.price'],
  });
  if (subscription.status === 'canceled' || subscription.cancel_at_period_end) {
    return { ...base, action: 'skipped', reason: 'stripe_cancelling_or_canceled' };
  }

  const currentPlan = planItem(subscription);
  if (!currentPlan) return { ...base, action: 'failed', reason: 'missing_plan_item' };

  const interval = currentPlan.price.recurring?.interval === 'year' ? 'year' : 'month';
  const plusPrice = await findPlusBasePrice(interval);
  if (!plusPrice) return { ...base, action: 'failed', reason: `missing_plus_${interval}_price` };

  const plusSeatPriceId = await findVesselSeatPriceId(VESSEL_PLUS_SEAT_TIER);
  const seatItem = subscription.items.data.find((item) => isSeatPrice(item.price));
  if (seatItem && !plusSeatPriceId) {
    return { ...base, action: 'failed', reason: 'missing_plus_seat_price' };
  }

  const nextItems = subscription.items.data.map((item) => ({
    price: isSeatPrice(item.price) ? (plusSeatPriceId as string) : plusPrice.id,
    quantity: item.quantity ?? 1,
  }));

  let seatEffectiveAt: number | null = null;
  let seatSubscription: Stripe.Subscription | null = null;
  if (interval === 'year' && candidate.stripeCustomerId) {
    seatSubscription = await findVesselSeatSubscription(
      candidate.stripeCustomerId,
      subscription.id,
    );
    if (seatSubscription && !plusSeatPriceId) {
      return { ...base, action: 'failed', reason: 'missing_plus_seat_price' };
    }
  }

  if (dryRun) {
    return {
      ...base,
      action: 'scheduled',
      effectiveAt: new Date(subscription.current_period_end * 1000).toISOString(),
      currentAmountGbp: gbp(currentPlan.price.unit_amount),
      nextAmountGbp: gbp(plusPrice.unit_amount),
      interval,
    };
  }

  const effectiveUnix = await scheduleSubscriptionItemsAtPeriodEnd(subscription, nextItems);

  if (seatSubscription && plusSeatPriceId) {
    const expandedSeat = await stripe.subscriptions.retrieve(seatSubscription.id, {
      expand: ['items.data.price'],
    });
    const seatItems = expandedSeat.items.data.map((item) => ({
      price: plusSeatPriceId,
      quantity: item.quantity ?? 1,
    }));
    seatEffectiveAt = await scheduleSubscriptionItemsAtPeriodEnd(expandedSeat, seatItems);
  }

  const effectiveAt = new Date(effectiveUnix * 1000).toISOString();
  const { error } = await supabaseAdmin
    .from('users')
    .update({
      pending_subscription_tier: VESSEL_PLUS_TIER,
      pending_change_effective_at: effectiveAt,
    })
    .eq('id', candidate.userId);
  if (error) return { ...base, action: 'failed', reason: error.message };

  let emailed = false;
  if (candidate.email) {
    const sent = await sendPremiumToPlusMigrationEmail({
      toEmail: candidate.email,
      firstName: candidate.firstName,
      effectiveDate: effectiveAt,
      currentAmountGbp: gbp(currentPlan.price.unit_amount),
      nextAmountGbp: gbp(plusPrice.unit_amount),
      interval,
      seatEffectiveDate: seatEffectiveAt
        ? new Date(seatEffectiveAt * 1000).toISOString()
        : null,
    });
    emailed = sent.success;
  }

  return {
    ...base,
    action: 'scheduled',
    effectiveAt,
    emailed,
    currentAmountGbp: gbp(currentPlan.price.unit_amount),
    nextAmountGbp: gbp(plusPrice.unit_amount),
    interval,
  };
}

export async function migratePremiumVesselsToPlus(opts?: {
  dryRun?: boolean;
  includeTesting?: boolean;
}): Promise<{
  dryRun: boolean;
  candidates: number;
  scheduled: number;
  converted: number;
  skipped: number;
  failed: number;
  results: PremiumToPlusResult[];
}> {
  const dryRun = opts?.dryRun !== false;
  const candidates = await listPremiumToPlusCandidates({
    includeTesting: opts?.includeTesting,
  });
  const results: PremiumToPlusResult[] = [];

  for (const candidate of candidates) {
    try {
      results.push(await migrateOne(candidate, dryRun));
    } catch (error) {
      results.push({
        userId: candidate.userId,
        email: candidate.email,
        action: 'failed',
        reason: error instanceof Error ? error.message : 'migration_failed',
      });
    }
  }

  return {
    dryRun,
    candidates: candidates.length,
    scheduled: results.filter((row) => row.action === 'scheduled').length,
    converted: results.filter((row) => row.action === 'converted').length,
    skipped: results.filter((row) => row.action === 'skipped').length,
    failed: results.filter((row) => row.action === 'failed').length,
    results,
  };
}

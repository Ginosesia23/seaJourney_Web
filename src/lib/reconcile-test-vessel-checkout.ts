import type Stripe from 'stripe';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { VESSEL_STANDARD_TIER, VESSEL_PLUS_TIER } from '@/lib/vessel-plans';

// Local Stripe Checkout can finish without a webhook listener. Only fill an
// unclaimed test vessel account, never replace an existing subscription.
export async function reconcileTestVesselCheckout(
  session: Stripe.Checkout.Session,
  userId: string,
) {
  const origin = process.env.STRIPE_TEST_CHECKOUT_ORIGIN;
  const sub = session.subscription;
  const meta = session.metadata;
  if (
    process.env.NODE_ENV !== 'development' ||
    !origin ||
    !session.success_url?.startsWith(origin + '/payment-success?') ||
    session.livemode !== false ||
    session.mode !== 'subscription' ||
    session.status !== 'complete' ||
    session.payment_status !== 'paid' ||
    !sub ||
    typeof sub === 'string' ||
    sub.livemode !== false ||
    sub.status !== 'active' ||
    !meta?.vesselId ||
    !session.customer_email ||
    typeof sub.customer !== 'string' ||
    (typeof session.customer === 'string' ? session.customer : session.customer?.id) !==
      sub.customer ||
    session.client_reference_id !== userId ||
    meta.userId !== userId ||
    sub.metadata.userId !== userId ||
    sub.metadata.vesselId !== meta.vesselId
  )
    return;

  const price = sub.items.data.find((item) => item.price.id === meta.priceId)?.price;
  const tier = price?.metadata.tier;
  if (
    !price ||
    price.product !== process.env.STRIPE_VESSEL_SUBSCRIPTION_PRODUCT_ID?.trim() ||
    (tier !== VESSEL_STANDARD_TIER && tier !== VESSEL_PLUS_TIER) ||
    tier !== meta.tier ||
    tier !== sub.metadata.tier
  )
    return;

  const { data: vessel, error: lookupError } = await supabaseAdmin
    .from('vessels')
    .select('id')
    .eq('id', meta.vesselId)
    .eq('vessel_manager_id', userId)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!vessel) return;

  const { data: activated, error } = await supabaseAdmin
    .from('users')
    .update({
      subscription_tier: tier,
      subscription_status: 'active',
      stripe_subscription_id: sub.id,
      stripe_customer_id: sub.customer,
      cancel_at_period_end: sub.cancel_at_period_end,
      current_period_end: new Date(sub.current_period_end * 1000).toISOString(),
    })
    .eq('id', userId)
    .eq('email', session.customer_email)
    .eq('is_testing', true)
    .eq('role', 'vessel')
    .eq('active_vessel_id', vessel.id)
    .eq('subscription_tier', 'free')
    .eq('subscription_status', 'inactive')
    .is('personal_plan_paused_at', null)
    .is('stripe_subscription_id', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (activated) {
    const { syncVesselSeatQuantityForManager } = await import('./vessel-seats');
    await syncVesselSeatQuantityForManager({
      managerUserId: userId,
      vesselId: vessel.id,
      reason: 'test_checkout',
    });
  }
}

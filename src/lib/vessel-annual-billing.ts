/**
 * Annual vessel billing: Checkout Sessions cannot mix a yearly base with monthly seats.
 * Test-mode proof: Checkout rejects mixed intervals; flexible billing_mode is unavailable
 * on the current Stripe API/SDK; two subscriptions (annual base + monthly seats) succeed.
 */

import type Stripe from 'stripe';
import { stripe } from '@/lib/stripe';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { syncVesselSeatQuantityForManager } from '@/lib/vessel-seats';

export async function createVesselAnnualSetupCheckout(opts: {
  priceId: string;
  userId: string;
  userEmail: string;
  vesselId?: string | null;
  tier: string;
  origin: string;
}): Promise<{ sessionId: string; url: string | null }> {
  const session = await stripe.checkout.sessions.create({
    mode: 'setup',
    payment_method_types: ['card'],
    customer_email: opts.userEmail,
    client_reference_id: opts.userId,
    success_url: `${opts.origin}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${opts.origin}/offers`,
    metadata: {
      userId: opts.userId,
      priceId: opts.priceId,
      tier: opts.tier,
      vesselAnnual: '1',
      ...(opts.vesselId ? { vesselId: opts.vesselId } : {}),
    },
  });
  return { sessionId: session.id, url: session.url };
}

async function findCustomerId(email: string, existing?: string | null): Promise<string> {
  if (existing) return existing;
  const listed = await stripe.customers.list({ email, limit: 1 });
  if (listed.data[0]?.id) return listed.data[0].id;
  const created = await stripe.customers.create({ email });
  return created.id;
}

export async function completeVesselAnnualBilling(session: Stripe.Checkout.Session): Promise<{
  subscriptionId: string;
  seatSubscriptionId: string | null;
  customerId: string;
}> {
  const meta = session.metadata || {};
  const userId = meta.userId;
  const priceId = meta.priceId;
  const tier = (meta.tier || '').toLowerCase();
  if (!userId || !priceId) {
    throw new Error('Annual vessel checkout is missing metadata');
  }

  const setupIntentId =
    typeof session.setup_intent === 'string'
      ? session.setup_intent
      : session.setup_intent?.id;
  if (!setupIntentId) throw new Error('Annual vessel checkout has no setup intent');

  const setupIntent = await stripe.setupIntents.retrieve(setupIntentId);
  const paymentMethodId =
    typeof setupIntent.payment_method === 'string'
      ? setupIntent.payment_method
      : setupIntent.payment_method?.id;
  if (!paymentMethodId) throw new Error('No payment method on annual vessel setup');

  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, email, stripe_customer_id, stripe_subscription_id')
    .eq('id', userId)
    .maybeSingle();

  const customerId = await findCustomerId(
    (user?.email as string) || session.customer_email || '',
    (typeof session.customer === 'string' ? session.customer : session.customer?.id) ||
      (user?.stripe_customer_id as string | null),
  );

  await stripe.paymentMethods.attach(paymentMethodId, { customer: customerId }).catch(() => undefined);
  await stripe.customers.update(customerId, {
    invoice_settings: { default_payment_method: paymentMethodId },
  });

  if (user?.stripe_subscription_id) {
    return {
      subscriptionId: user.stripe_subscription_id as string,
      seatSubscriptionId: null,
      customerId,
    };
  }

  const base = await stripe.subscriptions.create({
    customer: customerId,
    items: [{ price: priceId, quantity: 1 }],
    default_payment_method: paymentMethodId,
    metadata: {
      userId,
      tier,
      vesselAnnual: '1',
      ...(meta.vesselId ? { vesselId: meta.vesselId } : {}),
    },
  });

  const vesselId = meta.vesselId || null;
  // Annual signup charges the yearly plan only. Approved seats are added later
  // on a monthly seat subscription anchored to the next seat cycle.
  const seatSubscriptionId: string | null = null;

  await supabaseAdmin
    .from('users')
    .update({
      stripe_customer_id: customerId,
      stripe_subscription_id: base.id,
      subscription_tier: tier,
      subscription_status: base.status === 'active' || base.status === 'trialing' ? 'active' : base.status,
    })
    .eq('id', userId);

  if (vesselId) {
    await syncVesselSeatQuantityForManager({managerUserId:userId,vesselId,reason:'annual_checkout'});
  }
  return { subscriptionId: base.id, seatSubscriptionId, customerId };
}

export async function findVesselSeatSubscription(
  customerId: string,
  baseSubscriptionId: string,
): Promise<Stripe.Subscription | null> {
  for await (const sub of stripe.subscriptions.list({customer:customerId,status:'all',limit:100})) {
    if (sub.metadata.vesselSeat === '1' && sub.metadata.baseSubscriptionId === baseSubscriptionId &&
        sub.status !== 'canceled' && sub.status !== 'incomplete_expired') return sub;
  }
  return null;
}

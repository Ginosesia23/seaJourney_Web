// app/api/stripe/verify-checkout-session/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { reconcileTestVesselCheckout } from '@/lib/reconcile-test-vessel-checkout';
import { stripe } from '@/lib/stripe';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

function jsonNoStore(data: any, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: {
      ...(init?.headers || {}),
      // Avoid any caching in Next/fetch/CDN layers
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
      'Surrogate-Control': 'no-store',
    },
  });
}

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);

    // Stripe success_url should pass:
    // /payment-success?session_id={CHECKOUT_SESSION_ID}
    const sessionId = url.searchParams.get('session_id') || url.searchParams.get('sessionId') || '';

    if (!sessionId || typeof sessionId !== 'string') {
      return jsonNoStore(
        {
          success: false,
          status: 'error',
          error: 'Missing session_id',
        },
        { status: 400 },
      );
    }

    const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    const auth = token ? await supabaseAdmin.auth.getUser(token) : null;
    const userId = auth?.data.user?.id;
    if (!userId) {
      return jsonNoStore(
        { success: false, error: 'Please sign in to verify your checkout.' },
        { status: 401 },
      );
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['subscription', 'customer'],
    });
    if (session.metadata?.userId !== userId) {
      return jsonNoStore(
        { success: false, error: 'Sign in with the account used for checkout.' },
        { status: 403 },
      );
    }
    if (session.status !== 'complete') {
      return jsonNoStore({ success: false, error: 'Checkout is not complete.' }, { status: 400 });
    }

    let subscriptionId =
      typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
    if (session.mode === 'setup' && session.metadata.vesselAnnual === '1') {
      const { completeVesselAnnualBilling } = await import('@/lib/vessel-annual-billing');
      subscriptionId = (await completeVesselAnnualBilling(session)).subscriptionId;
    } else if (process.env.NODE_ENV === 'development' && !session.livemode) {
      await reconcileTestVesselCheckout(session, userId);
    }

    // The client handles polling. A previous active plan cannot confirm this checkout.
    const { data: profile, error } = await supabaseAdmin
      .from('users')
      .select('subscription_tier, subscription_status, stripe_subscription_id')
      .eq('id', userId)
      .single();
    if (error) throw error;
    const active =
      subscriptionId &&
      profile.stripe_subscription_id === subscriptionId &&
      profile.subscription_status === 'active';
    return jsonNoStore({
      success: true,
      status: active ? 'success' : 'processing',
      tier: active ? profile.subscription_tier : session.metadata.tier,
      subscriptionId,
      productName: session.metadata.productName,
      alreadyUpdated: !!active,
    });
  } catch (err: any) {
    console.error('[VERIFY] ❌ Error verifying checkout session:', err);
    return jsonNoStore(
      {
        success: false,
        status: 'error',
        error: 'Unable to verify checkout right now.',
      },
      { status: 500 },
    );
  }
}

/**
 * Optional: keep POST for backwards compatibility if your client already calls POST.
 * It forwards to GET logic by translating body.sessionId -> ?session_id=
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const sessionId = body?.sessionId || body?.session_id;

    if (!sessionId || typeof sessionId !== 'string') {
      return jsonNoStore(
        { success: false, status: 'error', error: 'Missing sessionId' },
        { status: 400 },
      );
    }

    // Rebuild URL with query param and call GET handler
    const url = new URL(req.url);
    url.searchParams.set('session_id', sessionId);

    // Create a shallow clone request to reuse GET
    const rewrittenReq = new NextRequest(url.toString(), {
      method: 'GET',
      headers: req.headers,
    });

    return GET(rewrittenReq);
  } catch (err: any) {
    console.error('[VERIFY] ❌ Error in POST wrapper:', err);
    return jsonNoStore(
      { success: false, status: 'error', error: err?.message || 'Bad request' },
      { status: 400 },
    );
  }
}

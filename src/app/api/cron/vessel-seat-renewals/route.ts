import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { syncVesselSeatQuantityForManager } from '@/lib/vessel-seats';
import { seatTierForVesselTier } from '@/lib/vessel-plans';

export const maxDuration = 300;

// Backfill subscriptions already active at rollout and retry missed assignment events.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  let checked = 0;
  let failed = 0;
  let cursor = '';
  const testMode = process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_');
  for (;;) {
    let query = supabaseAdmin
      .from('users')
      .select('id,active_vessel_id,subscription_tier')
      .eq('role', 'vessel')
      .eq('subscription_status', 'active')
      .not('stripe_subscription_id', 'is', null)
      .not('active_vessel_id', 'is', null)
      .order('id')
      .limit(100);
    if (cursor) query = query.gt('id', cursor);
    if (testMode) query = query.eq('is_testing', true);
    else query = query.or('is_testing.is.null,is_testing.eq.false');
    const { data, error } = await query;
    if (error) throw error;
    if (!data.length) break;
    cursor = data[data.length - 1].id;
    for (const manager of data) {
      if (!seatTierForVesselTier(manager.subscription_tier)) continue;
      checked++;
      const result = await syncVesselSeatQuantityForManager({
        managerUserId: manager.id,
        vesselId: manager.active_vessel_id,
        reason: 'renewal_reconciliation',
      });
      if (!result.ok) {
        failed++;
        console.error('[seat-renewals]', manager.id, result.error);
      }
    }
  }
  return Response.json({ checked, failed }, { status: failed ? 500 : 200 });
}

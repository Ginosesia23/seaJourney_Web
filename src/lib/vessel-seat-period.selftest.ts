// Run with npx tsx src/lib/vessel-seat-period.selftest.ts. No external services.
import assert from 'node:assert/strict';
import { nextSeatAnniversary } from './vessel-seat-period';
import { seatTierForVesselTier, vesselMonthlyTotalGbp } from './vessel-plans';

async function run() {
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: 'sk_test_mock',
    STRIPE_VESSEL_SUBSCRIPTION_PRODUCT_ID: 'product',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_SERVICE_ROLE_KEY: 'mock',
  });
  const { stripe } = await import('./stripe');
  const { syncVesselSeatQuantityForManager: sync, countBillableSeats } =
    await import('./vessel-seats');
  const date = (d: string) => Date.parse(d + 'T10:30:00Z') / 1000;
  assert.equal(nextSeatAnniversary(date('2028-01-31'), date('2028-02-15')), date('2028-02-29'));
  assert.equal(nextSeatAnniversary(date('2028-01-31'), date('2028-02-29')), date('2028-03-31'));
  assert.equal(vesselMonthlyTotalGbp('vessel_plus', 3), 94.96);
  assert.equal(vesselMonthlyTotalGbp('vessel_standard', 3), 38.96);
  for (const tier of [
    'vessel_plus',
    'vessel_standard',
    'vessel_pro',
    'vessel_lite',
    'vessel_basic',
    'vessel_fleet',
  ]) {
    for (const annual of [false, true]) {
      const seatTier = seatTierForVesselTier(tier);
      const args = { managerUserId: 'm', vesselId: 'v', reason: 'test' };
      const now = Math.floor(Date.now() / 1000);
      const next = nextSeatAnniversary(now, now);
      const baseItem = {
        price: {
          metadata: { tier },
          product: 'product',
          currency: 'gbp',
          recurring: { interval: annual ? 'year' : 'month' },
        },
      };
      const base = {
        metadata: { vesselId: 'v' },
        id: 'base',
        status: 'active',
        customer: 'c',
        billing_cycle_anchor: now,
        current_period_start: now,
        current_period_end: next,
        items: { data: [baseItem] },
      };
      let ids = ['m', 'a', 'b', 'c', 'c'];
      let included = true;
      let writes = 0;
      let seat: any;
      let seatSub: any;
      global.fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('vessel_seat_audit_log'))
          return new Response(null, { status: 201 });
        if (url.pathname.endsWith('vessels')) return Response.json({ id: 'v', vessel_manager_id: 'm' });
        if (url.pathname.endsWith('vessel_plan_coverage_requests')) {
          return Response.json(
            [...new Set(ids)]
              .filter((id) => id !== 'm')
              .map((crew_user_id) => ({
                crew_user_id,
                status: 'approved',
                reviewed_at: '2026-06-02T10:00:00.000Z',
                updated_at: '2026-06-02T10:00:00.000Z',
                created_at: '2026-06-01T10:00:00.000Z',
              })),
          );
        }
        if (url.pathname.endsWith('users')) {
          if (url.searchParams.get('id') === 'eq.m')
            return Response.json({
              role: 'vessel',
              id: 'm',
              stripe_subscription_id: 'base',
              subscription_tier: tier,
            });
          return Response.json(
            [...new Set(ids)].map((id) => ({ id, role: id === 'm' ? 'vessel' : 'crew' })),
          );
        }
        assert.ok(url.pathname.endsWith('vessel_assignments'));
        if (init?.method === 'PATCH') {
          assert.equal(
            JSON.parse(String(init.body)).plus_premium_included,
            seatTier === 'vessel_plus_seat',
          );
          included = false;
          return new Response(null, { status: 204 });
        }
        return Response.json(
          ids.map((user_id) => ({
            user_id,
            created_at: '2026-06-01T09:00:00.000Z',
            grandfather_crew_boost: included,
            seat_billing_approved: true,
          })),
        );
      };
      const price = {
        id: 'price',
        currency: 'gbp',
        metadata: { tier: seatTier },
        recurring: { interval: 'month', interval_count: 1 },
      };
      const create = (input: any) => {
        writes++;
        assert.equal(input.quantity, 3);
        assert.equal(input.metadata.includedUntil, String(next));
        seat = { id: 'item', price, quantity: input.quantity, metadata: input.metadata };
      };
      Object.assign(stripe.prices, { list: async () => ({ data: [price] }) });
      Object.assign(stripe.subscriptions, {
        retrieve: async () => ({
          ...base,
          items: { data: !annual && seat ? [baseItem, seat] : [baseItem] },
        }),
        list: async function* () {
          if (seatSub) yield seatSub;
        },
        create: async (input: any) => {
          assert.ok(annual);
          assert.equal(input.billing_cycle_anchor, next);
          assert.equal(input.proration_behavior, 'none');
          create(input.items[0]);
          seatSub = { ...base, id: 'monthly', metadata: input.metadata, items: { data: [seat] } };
        },
        update: async (id: string, input: any) => {
          assert.equal(id, 'monthly');
          Object.assign(seatSub, input);
        },
      });
      Object.assign(stripe.subscriptionItems, {
        create: async (input: any) => {
          assert.ok(!annual);
          assert.equal(input.proration_behavior, 'none');
          create(input);
        },
        update: async (id: string, input: any) => {
          assert.equal(input.proration_behavior, 'none');
          seat.quantity = input.quantity;
          writes++;
        },
        del: async (id: string, input: any) => {
          assert.equal(input.proration_behavior, 'none');
          seat = null;
        },
      });
      assert.equal(await countBillableSeats('v'), 3);
      assert.equal((await sync(args)).quantity, 3);
      assert.equal((await sync(args)).quantity, 3);
      assert.equal(writes, 1);
      assert.ok(included);
      ids = ['m', 'a', 'b'];
      assert.equal((await sync(args)).quantity, 2);
      assert.equal(seat.quantity, 2);
      assert.ok(included);
      (seatSub || base).current_period_start = next;
      assert.ok((await sync(args)).ok);
      assert.equal(included, false);
      assert.equal(await countBillableSeats('v'), 2);
      ids = ['m'];
      assert.equal((await sync(args)).quantity, 0);
      if (annual) assert.equal(seatSub.cancel_at_period_end, true);
      else assert.equal(seat, null);
    }
  }
  console.log('Seat renewal tests passed for 6 tiers × 2 billing intervals');
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

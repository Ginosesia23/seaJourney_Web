import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { listVesselSeatAssignments } from '@/lib/vessel-seats';
import { syncApprovedCrewVesselAccess } from '@/lib/vessel-crew-access.server';
import { saleTierForVesselPricing, VESSEL_PLAN_PRICING } from '@/lib/vessel-plans';

async function authUser(req: NextRequest) {
  const auth = req.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const client = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data } = await client.auth.getUser();
  return data.user ?? null;
}

async function authorizeVesselManager(userId: string, vesselId: string) {
  const { data: actor } = await supabaseAdmin
    .from('users')
    .select('id, role')
    .eq('id', userId)
    .maybeSingle();
  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('id, vessel_manager_id')
    .eq('id', vesselId)
    .maybeSingle();
  if (!vessel?.vessel_manager_id) return { ok: false as const, status: 400, error: 'No vessel manager' };
  const isAdmin = actor?.role === 'admin';
  const isManager = userId === vessel.vessel_manager_id;
  if (!isAdmin && !isManager) return { ok: false as const, status: 403, error: 'Forbidden' };
  return { ok: true as const, managerId: vessel.vessel_manager_id as string };
}

/**
 * GET /api/vessel-seats?vesselId=
 * Lists assigned crew and whether each seat is approved for the next billing cycle.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await authUser(req);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const vesselId = req.nextUrl.searchParams.get('vesselId')?.trim();
    if (!vesselId) return NextResponse.json({ error: 'vesselId required' }, { status: 400 });

    const access = await authorizeVesselManager(user.id, vesselId);
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

    const { data: manager } = await supabaseAdmin
      .from('users')
      .select('subscription_tier, subscription_status')
      .eq('id', access.managerId)
      .maybeSingle();

    const seats = await listVesselSeatAssignments(vesselId);
    try {
      await syncApprovedCrewVesselAccess(vesselId);
    } catch (syncError) {
      console.error('[vessel-seats] data access sync failed', syncError);
    }
    const saleTier = saleTierForVesselPricing(manager?.subscription_tier);
    return NextResponse.json({
      seats: seats.map((seat) => ({
        userId: seat.userId,
        name: seat.name,
        seatBillingApproved: seat.seatBillingApproved,
        coverageApproved: seat.coverageApproved,
        billable: seat.billable,
      })),
      pendingCount: seats.filter((seat) => !seat.billable).length,
      approvedCount: seats.filter((seat) => seat.billable).length,
      seatPriceGbp: saleTier ? VESSEL_PLAN_PRICING[saleTier].seatMonthlyGbp : null,
    });
  } catch (e) {
    console.error('[vessel-seats]', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'seat_list_failed' },
      { status: 500 },
    );
  }
}

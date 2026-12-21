import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { syncVesselSeatQuantityForManager } from '@/lib/vessel-seats';

/**
 * POST /api/vessel-seats/sync
 * Body: { vesselId }
 * Syncs Stripe seat quantity for the vessel's manager (next-cycle proration).
 */
export async function POST(req: NextRequest) {
  try {
    const auth = req.headers.get('authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    if (!token) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
    const client = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: userData } = await client.auth.getUser();
    const actorId = userData.user?.id;
    if (!actorId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const vesselId = body.vesselId as string | undefined;
    if (!vesselId) {
      return NextResponse.json({ error: 'vesselId required' }, { status: 400 });
    }

    const { data: vessel } = await supabaseAdmin
      .from('vessels')
      .select('id, vessel_manager_id')
      .eq('id', vesselId)
      .maybeSingle();

    if (!vessel?.vessel_manager_id) {
      return NextResponse.json({ error: 'No vessel manager' }, { status: 400 });
    }

    const { data: actor } = await supabaseAdmin
      .from('users')
      .select('id, role')
      .eq('id', actorId)
      .maybeSingle();

    const isAdmin = actor?.role === 'admin';
    const isManager = actorId === vessel.vessel_manager_id;
    if (!isAdmin && !isManager) {
      // Self-service joins and departures also trigger a server-side recount.
      // Never accept a quantity from the caller or expose the vessel's count to crew.
      const { data: assignment } = await supabaseAdmin
        .from('vessel_assignments')
        .select('id')
        .eq('user_id', actorId)
        .eq('vessel_id', vesselId)
        .or(`end_date.is.null,updated_at.gte.${new Date(Date.now()-300000).toISOString()}`)
        .limit(1)
        .maybeSingle();
      if (!assignment) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const result = await syncVesselSeatQuantityForManager({
      managerUserId: vessel.vessel_manager_id as string,
      vesselId,
      actorUserId: actorId,
      reason: isAdmin || isManager ? body.reason || 'manual_sync' : 'crew_assignment_change',
    });

    return NextResponse.json(isAdmin || isManager ? result : { ok: result.ok }, {
      status: result.ok ? 200 : 500,
    });
  } catch (e) {
    console.error('[vessel-seats/sync]', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'sync_failed' },
      { status: 500 },
    );
  }
}

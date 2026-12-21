import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { approveVesselSeatBilling } from '@/lib/vessel-seats';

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

/**
 * POST /api/vessel-seats/approve
 * Body: { vesselId, crewUserId }
 * Approves a current crew member onto a paid seat for the next billing cycle.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await authUser(req);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const vesselId = typeof body.vesselId === 'string' ? body.vesselId.trim() : '';
    const crewUserId = typeof body.crewUserId === 'string' ? body.crewUserId.trim() : '';
    if (!vesselId || !crewUserId) {
      return NextResponse.json({ error: 'vesselId and crewUserId required' }, { status: 400 });
    }

    const { data: actor } = await supabaseAdmin
      .from('users')
      .select('id, role')
      .eq('id', user.id)
      .maybeSingle();
    const { data: vessel } = await supabaseAdmin
      .from('vessels')
      .select('id, vessel_manager_id')
      .eq('id', vesselId)
      .maybeSingle();
    if (!vessel?.vessel_manager_id) {
      return NextResponse.json({ error: 'No vessel manager' }, { status: 400 });
    }
    const isAdmin = actor?.role === 'admin';
    const isManager = user.id === vessel.vessel_manager_id;
    if (!isAdmin && !isManager) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const result = await approveVesselSeatBilling({
      vesselId,
      crewUserId,
      actorUserId: user.id,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('[vessel-seats/approve]', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'seat_approve_failed' },
      { status: 500 },
    );
  }
}

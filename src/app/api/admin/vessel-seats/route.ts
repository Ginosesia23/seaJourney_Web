import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  estimateMonthlyTotalForManagerTier,
  listVesselSeatAssignments,
} from '@/lib/vessel-seats';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { canonicalizeVesselTier } from '@/supabase/database/subscription-helpers';

async function requireAdmin(req: NextRequest) {
  const auth = req.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const client = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData } = await client.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) return null;

  const { data: profile } = await supabaseAdmin
    .from('users')
    .select('id, role')
    .eq('id', userId)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') return null;
  return profile;
}

/**
 * GET /api/admin/vessel-seats?vesselId=
 * Admin: base tier, seat list, billable count, monthly total estimate, audit log.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const vesselId = req.nextUrl.searchParams.get('vesselId');
  if (!vesselId) {
    return NextResponse.json({ error: 'vesselId required' }, { status: 400 });
  }

  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('id, name, vessel_manager_id')
    .eq('id', vesselId)
    .maybeSingle();

  if (!vessel) {
    return NextResponse.json({ error: 'Vessel not found' }, { status: 404 });
  }

  let managerTier: string | null = null;
  let managerEmail: string | null = null;
  if (vessel.vessel_manager_id) {
    const { data: manager } = await supabaseAdmin
      .from('users')
      .select('email, subscription_tier')
      .eq('id', vessel.vessel_manager_id)
      .maybeSingle();
    managerTier = canonicalizeVesselTier(manager?.subscription_tier);
    managerEmail = manager?.email ?? null;
  }

  const seats = await listVesselSeatAssignments(vesselId);
  const billableSeats = seats.length;
  const monthlyTotalGbp = estimateMonthlyTotalForManagerTier(managerTier, billableSeats);

  const { data: audit } = await supabaseAdmin
    .from('vessel_seat_audit_log')
    .select('id, previous_count, next_count, reason, details, created_at, actor_user_id')
    .eq('vessel_id', vesselId)
    .order('created_at', { ascending: false })
    .limit(50);

  return NextResponse.json({
    vesselId: vessel.id,
    vesselName: vessel.name,
    baseTier: managerTier,
    managerEmail,
    billableSeats,
    totalAssigned: seats.length,
    grandfathered: seats.filter((s) => s.grandfather).length,
    monthlyTotalGbp,
    seats,
    audit: audit || [],
  });
}

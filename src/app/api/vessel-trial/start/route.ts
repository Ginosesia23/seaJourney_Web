import { NextRequest, NextResponse } from 'next/server';

import { isVesselSaleTier, startVesselDbTrial } from '@/lib/vessel-trial';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

/**
 * POST /api/vessel-trial/start
 * Body: { vesselId, tier: 'vessel_standard' | 'vessel_plus' }
 * Starts the one-time DB trial after verified claim. No Stripe / no card.
 */
export async function POST(req: NextRequest) {
  const authHeader = req.headers.get('authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const {
    data: { user },
    error: authError,
  } = await supabaseAdmin.auth.getUser(token);
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { vesselId?: string; tier?: string } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const vesselId = (body.vesselId || '').trim();
  const tier = (body.tier || '').trim();
  if (!vesselId) {
    return NextResponse.json({ error: 'vesselId required' }, { status: 400 });
  }
  if (!isVesselSaleTier(tier)) {
    return NextResponse.json(
      { error: 'tier must be vessel_standard or vessel_plus' },
      { status: 400 },
    );
  }

  const { data: profile } = await supabaseAdmin
    .from('users')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || String(profile.role).toLowerCase() !== 'vessel') {
    return NextResponse.json({ error: 'Only vessel accounts can start a vessel trial' }, { status: 403 });
  }

  const result = await startVesselDbTrial({
    vesselId,
    managerUserId: user.id,
    tier,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    tier,
    endsAt: result.endsAt,
    message:
      tier === 'vessel_plus'
        ? 'Plus trial started. Up to 10 assigned crew get Premium during the trial; inclusion ends if unpaid.'
        : 'Standard trial started. Crew seats are free during the trial.',
  });
}

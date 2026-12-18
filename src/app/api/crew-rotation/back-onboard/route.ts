import { NextRequest, NextResponse } from 'next/server';

import { resumeCrewFromLeave } from '@/lib/crew-rotation/resume-crew-from-leave';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

/**
 * POST /api/crew-rotation/back-onboard
 *
 * Crew (session user) ends On Leave and returns onboard for a vessel.
 * Resumes AIS when they were tracking before leave and still qualify;
 * otherwise restores their last non-leave daily state on the vessel.
 *
 * Body: { vesselId: string, dateIso?: string }
 */
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const token = authHeader.slice(7);
    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const vesselId = typeof body.vesselId === 'string' ? body.vesselId : '';
    if (!vesselId) {
      return NextResponse.json({ error: 'Missing vesselId' }, { status: 400 });
    }

    const dateIso =
      typeof body.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dateIso)
        ? body.dateIso
        : undefined;

    const result = await resumeCrewFromLeave({
      userId: user.id,
      vesselId,
      asOfIso: dateIso,
      reEnableTracking: true,
      alignNoteTag: 'crew back onboard',
    });

    return NextResponse.json(result);
  } catch (err: unknown) {
    const status =
      err && typeof err === 'object' && 'status' in err && typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[crew-rotation/back-onboard]', err);
    return NextResponse.json({ error: message }, { status });
  }
}

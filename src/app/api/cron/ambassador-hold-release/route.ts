import { NextRequest, NextResponse } from 'next/server';

import { releaseHeldCommissions } from '@/lib/ambassador/commission';

/**
 * GET /api/cron/ambassador-hold-release
 * Daily: promote held ambassador commissions to payable after the 30-day hold.
 * Requires Authorization: Bearer ${CRON_SECRET}.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await releaseHeldCommissions();
    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    console.error('[ambassador-hold-release cron]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Hold release failed' },
      { status: 500 },
    );
  }
}
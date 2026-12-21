import { NextRequest, NextResponse } from 'next/server';

import { pauseExpiredUnpaidVesselTrials } from '@/lib/vessel-trial';

/**
 * GET /api/cron/vessel-trial-expiry
 * Pause AIS fetch for vessels whose unpaid DB trial has ended.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get('authorization');
  if (secret && auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await pauseExpiredUnpaidVesselTrials();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[cron/vessel-trial-expiry]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed' },
      { status: 500 },
    );
  }
}

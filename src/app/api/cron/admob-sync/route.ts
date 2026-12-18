import { NextRequest, NextResponse } from 'next/server';

import { syncAdMobEarnings } from '@/lib/admob/sync';

/**
 * GET /api/cron/admob-sync
 *
 * Daily Vercel cron — pulls AdMob estimated earnings into admob_earnings_daily.
 * `?dryRun=1` fetches without writing. Optional `?days=14` lookback.
 * Requires Authorization: Bearer ${CRON_SECRET}.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const dryRun = req.nextUrl.searchParams.get('dryRun') === '1';
    const daysRaw = req.nextUrl.searchParams.get('days');
    // Default 40 days so month-to-date / last-month views stay populated.
    const lookbackDays = daysRaw ? Math.min(90, Math.max(1, Number(daysRaw) || 40)) : 40;

    const result = await syncAdMobEarnings({
      dryRun,
      lookbackDays,
      triggeredBy: 'cron',
    });

    return NextResponse.json(result);
  } catch (err: unknown) {
    console.error('[admob-sync cron]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'AdMob sync failed' },
      { status: 500 },
    );
  }
}
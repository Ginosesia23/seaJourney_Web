import { NextRequest, NextResponse } from 'next/server';

import { getEmailAutomationSettings } from '@/lib/email/email-automation-settings';
import {
  resolveRecapMonth,
  runMonthlyCrewRecaps,
} from '@/lib/email/monthly-crew-recap';

/**
 * GET /api/cron/monthly-crew-recap
 *
 * Monthly (Vercel cron, 1st of month 09:00 UTC) personalized sea-time
 * recap emails for crew + captains.
 *
 * Query:
 * - dryRun=1
 * - month=YYYY-MM (defaults to previous calendar month)
 * - limit=N (optional)
 * - userId=uuid (optional single-user test)
 * - force=1 (ignore admin automation kill switch — for ops)
 *
 * Auth: Authorization: Bearer ${CRON_SECRET}
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const dryRun = req.nextUrl.searchParams.get('dryRun') === '1';
    const force = req.nextUrl.searchParams.get('force') === '1';
    const monthKey = req.nextUrl.searchParams.get('month');
    const limitRaw = req.nextUrl.searchParams.get('limit');
    const limit = limitRaw ? Number(limitRaw) : undefined;
    const userId = req.nextUrl.searchParams.get('userId');

    if (!force && !dryRun) {
      const automation = await getEmailAutomationSettings();
      if (!automation.monthlyCrewRecapEnabled) {
        return NextResponse.json({
          skipped: true,
          reason: 'monthly_crew_recap_disabled',
          message:
            'Monthly crew recap automation is turned off in Admin → Email.',
        });
      }
    }

    const month = resolveRecapMonth(monthKey);
    const results = await runMonthlyCrewRecaps({
      dryRun,
      monthKey: month.monthKey,
      limit: Number.isFinite(limit) ? limit : undefined,
      userIds: userId ? [userId] : undefined,
    });

    const count = (status: string) =>
      results.filter((r) => r.status === status).length;

    return NextResponse.json({
      dryRun,
      monthKey: month.monthKey,
      monthLabel: month.monthLabel,
      sent: count('sent'),
      dryRunCount: count('dry_run'),
      skippedNoActivity: count('skipped_no_activity'),
      skippedOptOut: count('skipped_opt_out'),
      skippedNoEmail: count('skipped_no_email'),
      skippedDuplicate: count('skipped_duplicate'),
      skippedTesting: count('skipped_testing'),
      failed: count('failed'),
      results: results.slice(0, 100),
    });
  } catch (err: unknown) {
    console.error('[monthly-crew-recap cron]', err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Monthly crew recap failed',
      },
      { status: 500 },
    );
  }
}

import { NextRequest } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { admobError, admobJson } from '@/lib/admob/http';
import { syncAdMobEarnings } from '@/lib/admob/sync';

/**
 * POST /api/admin/admob/sync
 * Manual backfill / refresh for admins.
 * Body: { dryRun?: boolean, days?: number, startDate?: string, endDate?: string }
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      dryRun?: boolean;
      days?: number;
      startDate?: string;
      endDate?: string;
    };

    const lookbackDays =
      typeof body.days === 'number' ? Math.min(90, Math.max(1, body.days)) : 45;

    const result = await syncAdMobEarnings({
      dryRun: body.dryRun === true,
      lookbackDays,
      startDate: body.startDate,
      endDate: body.endDate,
      triggeredBy: `admin:${auth.userId}`,
    });

    return admobJson(result);
  } catch (err) {
    return admobError('sync', err);
  }
}
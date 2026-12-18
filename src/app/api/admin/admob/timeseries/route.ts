import { NextRequest } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { admobError, admobJson } from '@/lib/admob/http';
import { getAdMobTimeseries } from '@/lib/admob/queries';
import type { AdMobRange } from '@/lib/admob/types';

function parseRange(raw: string | null): AdMobRange {
  if (raw === '7d' || raw === '90d' || raw === 'mtd' || raw === 'last_month') return raw;
  return '30d';
}

/** GET /api/admin/admob/timeseries — daily earnings series (DB only). */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    const range = parseRange(req.nextUrl.searchParams.get('range'));
    return admobJson(await getAdMobTimeseries(range));
  } catch (err) {
    return admobError('timeseries', err);
  }
}
import { NextRequest } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { admobError, admobJson } from '@/lib/admob/http';
import { getAdMobSummary } from '@/lib/admob/queries';
import type { AdMobRange } from '@/lib/admob/types';

function parseRange(raw: string | null): AdMobRange {
  if (raw === '7d' || raw === '90d' || raw === 'mtd' || raw === 'last_month') return raw;
  return '30d';
}

/** GET /api/admin/admob/summary — KPIs from cached AdMob earnings (DB only). */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    const range = parseRange(req.nextUrl.searchParams.get('range'));
    return admobJson(await getAdMobSummary(range));
  } catch (err) {
    return admobError('summary', err);
  }
}
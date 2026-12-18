import { NextRequest, NextResponse } from 'next/server';

import { requireUser } from '@/lib/applications/auth';
import { getAmbassadorPortalForUserId } from '@/lib/ambassador/portal';

/**
 * GET /api/ambassador/portal
 * Linked ambassador account only. Aggregate stats — no referred user PII.
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if ('error' in auth) return auth.error;

  try {
    const summary = await getAmbassadorPortalForUserId(auth.userId);
    if (!summary) {
      return NextResponse.json(
        { error: 'Not an ambassador', isAmbassador: false },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      { isAmbassador: true, ...summary },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[ambassador/portal]', err);
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to load portal',
        hint: /does not exist|42P01/i.test(err instanceof Error ? err.message : '')
          ? 'Run sql/create-ambassador-program.sql in Supabase'
          : undefined,
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
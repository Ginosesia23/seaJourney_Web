import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { migratePremiumVesselsToPlus } from '@/lib/premium-to-plus-migration';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/premium-to-plus
 * Dry-run: list Vessel Premium accounts that would move to SeaJourney Plus.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const includeTesting = req.nextUrl.searchParams.get('includeTesting') === '1';
  try {
    const result = await migratePremiumVesselsToPlus({
      dryRun: true,
      includeTesting,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Preview failed' },
      { status: 500 },
    );
  }
}

/**
 * POST /api/admin/premium-to-plus
 * Schedule Vessel Premium accounts onto SeaJourney Plus at the next renewal
 * and email each manager. Requires { confirm: true }.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  if (body?.confirm !== true) {
    return NextResponse.json(
      { error: 'Set confirm: true after reviewing the preview' },
      { status: 400 },
    );
  }

  try {
    const result = await migratePremiumVesselsToPlus({
      dryRun: false,
      includeTesting: body?.includeTesting === true,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Migration failed' },
      { status: 500 },
    );
  }
}

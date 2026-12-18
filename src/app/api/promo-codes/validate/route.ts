import { NextRequest, NextResponse } from 'next/server';

import { lookupActiveAmbassadorCode, normalizeAmbassadorCode } from '@/lib/ambassador/redeem';
import { lookupActivePartnerCode } from '@/lib/partner-promo';

/**
 * GET /api/promo-codes/validate?code=
 * Public: preview a signup code. Tries ambassador codes first, then school partner codes.
 */
export async function GET(req: NextRequest) {
  const code = normalizeAmbassadorCode(req.nextUrl.searchParams.get('code'));
  if (!code) {
    return NextResponse.json({ valid: false, error: 'Enter a code' }, { status: 400 });
  }

  const ambassador = await lookupActiveAmbassadorCode(code);
  if (ambassador) {
    return NextResponse.json({
      valid: true,
      type: 'ambassador',
      companyName: ambassador.ambassadorName,
      ambassadorName: ambassador.ambassadorName,
      rewardTier: ambassador.rewardTier,
      rewardDays: ambassador.rewardDays,
    });
  }

  const found = await lookupActivePartnerCode(code);
  if (!found) {
    return NextResponse.json({ valid: false, error: 'Invalid or expired code' });
  }
  if (found.exhausted) {
    return NextResponse.json({
      valid: false,
      error: 'This code has reached its signup limit',
    });
  }

  return NextResponse.json({
    valid: true,
    type: 'partner',
    companyName: found.companyName,
    rewardTier: found.rewardTier,
    rewardDays: found.rewardDays,
  });
}
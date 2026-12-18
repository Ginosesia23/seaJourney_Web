import { NextRequest, NextResponse } from 'next/server';

import { requireUser } from '@/lib/applications/auth';
import { userIsLinkedAmbassador } from '@/lib/ambassador/portal';

/** GET /api/ambassador/me — whether the signed-in user is linked to an ambassador profile. */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if ('error' in auth) return auth.error;

  try {
    const isAmbassador = await userIsLinkedAmbassador(auth.userId);
    return NextResponse.json(
      { isAmbassador },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[ambassador/me]', err);
    return NextResponse.json({ isAmbassador: false }, { status: 200 });
  }
}
import { NextRequest } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { sendAmbassadorPayoutProofEmail } from '@/lib/ambassador-payout-email';
import { generateAmbassadorPayouts, markPayoutSent } from '@/lib/ambassador/payouts';

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * POST /api/admin/ambassadors/payouts
 * body.action: generate | send_proof | mark_sent
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    const body = (await req.json()) as {
      action?: 'generate' | 'send_proof' | 'mark_sent';
      ambassadorId?: string;
      payoutId?: string;
      forceBelowMinimum?: boolean;
    };

    if (body.action === 'generate') {
      const result = await generateAmbassadorPayouts({
        ambassadorId: body.ambassadorId,
        createdBy: auth.userId,
        forceBelowMinimum: body.forceBelowMinimum === true,
      });
      return json(result);
    }

    if (body.action === 'send_proof') {
      if (!body.payoutId) return json({ error: 'payoutId required' }, 400);
      const result = await sendAmbassadorPayoutProofEmail(body.payoutId);
      if (!result.success) return json({ error: result.error || 'Send failed' }, 400);
      return json({ ok: true });
    }

    if (body.action === 'mark_sent') {
      if (!body.payoutId) return json({ error: 'payoutId required' }, 400);
      await markPayoutSent(body.payoutId);
      return json({ ok: true });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (err) {
    console.error('[admin/ambassadors/payouts]', err);
    return json({ error: err instanceof Error ? err.message : 'Payout action failed' }, 500);
  }
}
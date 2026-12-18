import { NextRequest } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { normalizeAmbassadorCode, isValidAmbassadorCodeFormat } from '@/lib/ambassador/redeem';
import { listAmbassadors, listRecentAttributions, mapAmbassadorRow } from '@/lib/ambassador/queries';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** GET /api/admin/ambassadors — list ambassadors or ?attributions=1 global signups */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    if (req.nextUrl.searchParams.get('attributions') === '1') {
      const q = req.nextUrl.searchParams.get('q') || undefined;
      const rows = await listRecentAttributions({ q, limit: 200 });
      return json({ attributions: rows });
    }

    const items = await listAmbassadors();
    return json({ ambassadors: items });
  } catch (err) {
    console.error('[admin/ambassadors GET]', err);
    return json(
      {
        error: err instanceof Error ? err.message : 'Failed to load ambassadors',
        hint:
          /does not exist|42P01/i.test(err instanceof Error ? err.message : '')
            ? 'Run sql/create-ambassador-program.sql in Supabase'
            : undefined,
      },
      500,
    );
  }
}

/** POST /api/admin/ambassadors — create ambassador (+ optional first code) */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    const body = (await req.json()) as {
      name?: string;
      email?: string;
      userId?: string | null;
      paymentNotes?: string | null;
      notes?: string | null;
      code?: string | null;
      commissionRate?: number;
      payoutMinimumGbp?: number;
    };

    const name = (body.name || '').trim();
    const email = (body.email || '').trim().toLowerCase();
    if (!name || !email) {
      return json({ error: 'Name and email are required' }, 400);
    }

    const { data: inserted, error } = await supabaseAdmin
      .from('ambassadors')
      .insert({
        name,
        email,
        user_id: body.userId || null,
        payment_notes: body.paymentNotes || null,
        notes: body.notes || null,
        commission_rate: body.commissionRate ?? 0.25,
        payout_minimum_gbp: body.payoutMinimumGbp ?? 50,
        created_by: auth.userId,
      })
      .select('*')
      .maybeSingle();

    if (error || !inserted) {
      return json({ error: error?.message || 'Could not create ambassador' }, 400);
    }

    let code = null;
    const rawCode = (body.code || '').trim();
    if (rawCode) {
      const normalized = normalizeAmbassadorCode(rawCode);
      if (!isValidAmbassadorCodeFormat(normalized)) {
        return json(
          {
            ambassador: mapAmbassadorRow(inserted as Record<string, unknown>),
            error: 'Ambassador created but code format is invalid',
          },
          400,
        );
      }
      const { data: codeRow, error: codeErr } = await supabaseAdmin
        .from('ambassador_codes')
        .insert({
          ambassador_id: inserted.id,
          code: normalized,
          reward_tier: 'premium',
          reward_days: 30,
        })
        .select('*')
        .maybeSingle();
      if (codeErr) {
        return json(
          {
            ambassador: mapAmbassadorRow(inserted as Record<string, unknown>),
            error: codeErr.message,
          },
          400,
        );
      }
      code = codeRow;
    }

    return json({
      ambassador: mapAmbassadorRow(inserted as Record<string, unknown>),
      code,
    });
  } catch (err) {
    console.error('[admin/ambassadors POST]', err);
    return json({ error: err instanceof Error ? err.message : 'Create failed' }, 500);
  }
}
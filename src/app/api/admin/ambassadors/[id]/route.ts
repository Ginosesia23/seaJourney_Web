import { NextRequest } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { getAmbassadorDetail, mapAmbassadorRow } from '@/lib/ambassador/queries';
import { endAmbassador, forfeitAmbassador } from '@/lib/ambassador/payouts';
import { linkAmbassadorToUser, unlinkAmbassadorUser } from '@/lib/ambassador/link-account';
import {
  isValidAmbassadorCodeFormat,
  mapAmbassadorCodeRow,
  normalizeAmbassadorCode,
} from '@/lib/ambassador/redeem';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/ambassadors/:id */
export async function GET(req: NextRequest, ctx: Ctx) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    const { id } = await ctx.params;
    const detail = await getAmbassadorDetail(id);
    if (!detail) return json({ error: 'Not found' }, 404);
    return json(detail);
  } catch (err) {
    console.error('[admin/ambassadors/:id GET]', err);
    return json({ error: err instanceof Error ? err.message : 'Failed' }, 500);
  }
}

/** PATCH /api/admin/ambassadors/:id — update fields, end, forfeit, or add/toggle code */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const auth = await requireAdmin(req);
  if ('error' in auth) return auth.error;

  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as {
      action?: 'end' | 'forfeit' | 'add_code' | 'toggle_code' | 'update' | 'link_user' | 'unlink_user';
      forfeitReason?: string;
      code?: string;
      codeId?: string;
      isActive?: boolean;
      name?: string;
      email?: string;
      paymentNotes?: string | null;
      notes?: string | null;
      userId?: string | null;
    };

    if (body.action === 'end') {
      await endAmbassador(id);
      return json({ ok: true });
    }

    if (body.action === 'forfeit') {
      await forfeitAmbassador(id, body.forfeitReason || 'forfeited');
      return json({ ok: true });
    }

    if (body.action === 'link_user') {
      if (!body.userId) return json({ error: 'userId required' }, 400);
      const result = await linkAmbassadorToUser({
        ambassadorId: id,
        userId: body.userId,
      });
      if (!result.ok) return json({ error: result.error || 'Link failed' }, 400);
      return json({ ok: true });
    }

    if (body.action === 'unlink_user') {
      const result = await unlinkAmbassadorUser(id);
      if (!result.ok) return json({ error: result.error || 'Unlink failed' }, 400);
      return json({ ok: true });
    }

    if (body.action === 'add_code') {
      const normalized = normalizeAmbassadorCode(body.code);
      if (!isValidAmbassadorCodeFormat(normalized)) {
        return json({ error: 'Invalid code format' }, 400);
      }
      const { data, error } = await supabaseAdmin
        .from('ambassador_codes')
        .insert({
          ambassador_id: id,
          code: normalized,
          reward_tier: 'premium',
          reward_days: 30,
        })
        .select('*')
        .maybeSingle();
      if (error) return json({ error: error.message }, 400);
      return json({ code: mapAmbassadorCodeRow(data as Record<string, unknown>) });
    }

    if (body.action === 'toggle_code') {
      if (!body.codeId) return json({ error: 'codeId required' }, 400);
      const { data, error } = await supabaseAdmin
        .from('ambassador_codes')
        .update({ is_active: body.isActive !== false, updated_at: new Date().toISOString() })
        .eq('id', body.codeId)
        .eq('ambassador_id', id)
        .select('*')
        .maybeSingle();
      if (error) return json({ error: error.message }, 400);
      return json({ code: mapAmbassadorCodeRow(data as Record<string, unknown>) });
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.name != null) updates.name = body.name.trim();
    if (body.email != null) updates.email = body.email.trim().toLowerCase();
    if (body.paymentNotes !== undefined) updates.payment_notes = body.paymentNotes;
    if (body.notes !== undefined) updates.notes = body.notes;
    if (body.userId !== undefined) updates.user_id = body.userId;

    const { data, error } = await supabaseAdmin
      .from('ambassadors')
      .update(updates)
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error || !data) return json({ error: error?.message || 'Update failed' }, 400);
    return json({ ambassador: mapAmbassadorRow(data as Record<string, unknown>) });
  } catch (err) {
    console.error('[admin/ambassadors/:id PATCH]', err);
    return json({ error: err instanceof Error ? err.message : 'Failed' }, 500);
  }
}
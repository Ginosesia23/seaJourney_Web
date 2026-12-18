import { format } from 'date-fns';

import { supabaseAdmin } from '@/lib/supabaseAdmin';

import { getAmbassadorBalances, mapAmbassadorRow } from './queries';
import type { AmbassadorProofPayload } from './types';

function money2(n: number): number {
  return Math.round(n * 100) / 100;
}

function redactEmail(email: string | null | undefined): string {
  if (!email) return '—';
  const [local, domain] = email.split('@');
  if (!domain) return '—';
  const keep = local.slice(0, 2);
  return `${keep}***@${domain}`;
}

export async function generateAmbassadorPayouts(opts?: {
  ambassadorId?: string;
  createdBy?: string;
  forceBelowMinimum?: boolean;
}): Promise<{
  created: Array<{ payoutId: string; ambassadorId: string; amountGbp: number }>;
  skipped: Array<{ ambassadorId: string; payableGbp: number; reason: string }>;
}> {
  let query = supabaseAdmin
    .from('ambassadors')
    .select('*')
    .neq('status', 'forfeited');

  if (opts?.ambassadorId) {
    query = query.eq('id', opts.ambassadorId);
  }

  const { data: ambassadors, error } = await query;
  if (error) throw new Error(error.message);

  const created: Array<{ payoutId: string; ambassadorId: string; amountGbp: number }> = [];
  const skipped: Array<{ ambassadorId: string; payableGbp: number; reason: string }> = [];
  const periodLabel = format(new Date(), 'yyyy-MM');

  for (const row of ambassadors || []) {
    const amb = mapAmbassadorRow(row as Record<string, unknown>);
    const balances = await getAmbassadorBalances(amb.id);

    if (balances.payableGbp <= 0) {
      skipped.push({ ambassadorId: amb.id, payableGbp: 0, reason: 'no_payable_balance' });
      continue;
    }

    if (!opts?.forceBelowMinimum && balances.payableGbp < amb.payoutMinimumGbp) {
      skipped.push({
        ambassadorId: amb.id,
        payableGbp: balances.payableGbp,
        reason: `below_minimum_${amb.payoutMinimumGbp}`,
      });
      continue;
    }

    const { data: events, error: evErr } = await supabaseAdmin
      .from('ambassador_commission_events')
      .select('*')
      .eq('ambassador_id', amb.id)
      .eq('status', 'payable')
      .order('invoice_paid_at', { ascending: true });

    if (evErr) throw new Error(evErr.message);
    if (!events?.length) {
      skipped.push({ ambassadorId: amb.id, payableGbp: balances.payableGbp, reason: 'no_events' });
      continue;
    }

    const userIds = [...new Set(events.map((e) => e.user_id as string))];
    const { data: users } = await supabaseAdmin.from('users').select('id, email').in('id', userIds);
    const emailById = new Map((users || []).map((u) => [u.id as string, u.email as string | null]));

    const amountGbp = money2(
      events.reduce((sum, e) => sum + Number(e.commission_gbp || 0), 0),
    );

    const { count: signupCount } = await supabaseAdmin
      .from('ambassador_attributions')
      .select('id', { count: 'exact', head: true })
      .eq('ambassador_id', amb.id);

    const { count: paidSubscriberCount } = await supabaseAdmin
      .from('ambassador_attributions')
      .select('id', { count: 'exact', head: true })
      .eq('ambassador_id', amb.id)
      .eq('commission_eligible', true);

    const proofPayload: AmbassadorProofPayload = {
      ambassadorName: amb.name,
      ambassadorEmail: amb.email,
      periodLabel,
      generatedAt: new Date().toISOString(),
      amountGbp,
      signupCount: signupCount || 0,
      paidSubscriberCount: paidSubscriberCount || 0,
      lineItems: events.map((e) => ({
        invoiceId: e.stripe_invoice_id as string,
        subscriberEmail: redactEmail(emailById.get(e.user_id as string)),
        paidMonthIndex: Number(e.paid_month_index),
        invoicePaidAt: e.invoice_paid_at as string,
        grossGbp: Number(e.gross_gbp),
        commissionGbp: Number(e.commission_gbp),
      })),
    };

    const { data: payout, error: payErr } = await supabaseAdmin
      .from('ambassador_payouts')
      .insert({
        ambassador_id: amb.id,
        period_label: periodLabel,
        amount_gbp: amountGbp,
        status: 'pending',
        proof_payload: proofPayload,
        created_by: opts?.createdBy || null,
      })
      .select('id')
      .maybeSingle();

    if (payErr || !payout) {
      throw new Error(payErr?.message || 'Failed to create payout');
    }

    const eventIds = events.map((e) => e.id as string);
    const { error: attachErr } = await supabaseAdmin
      .from('ambassador_commission_events')
      .update({ status: 'paid', payout_id: payout.id })
      .in('id', eventIds)
      .eq('status', 'payable');

    if (attachErr) {
      await supabaseAdmin.from('ambassador_payouts').update({ status: 'cancelled' }).eq('id', payout.id);
      throw new Error(attachErr.message);
    }

    created.push({ payoutId: payout.id as string, ambassadorId: amb.id, amountGbp });
  }

  return { created, skipped };
}

export async function markPayoutSent(payoutId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from('ambassador_payouts')
    .update({ status: 'sent', sent_at: new Date().toISOString() })
    .eq('id', payoutId)
    .eq('status', 'pending');
  if (error) throw new Error(error.message);
}

export async function forfeitAmbassador(
  ambassadorId: string,
  reason: string,
): Promise<void> {
  const now = new Date().toISOString();

  const { error: ambErr } = await supabaseAdmin
    .from('ambassadors')
    .update({
      status: 'forfeited',
      ended_at: now,
      forfeit_reason: reason || 'forfeited',
      updated_at: now,
    })
    .eq('id', ambassadorId);

  if (ambErr) throw new Error(ambErr.message);

  await supabaseAdmin
    .from('ambassador_codes')
    .update({ is_active: false, updated_at: now })
    .eq('ambassador_id', ambassadorId);

  await supabaseAdmin
    .from('ambassador_commission_events')
    .update({ status: 'forfeited' })
    .eq('ambassador_id', ambassadorId)
    .in('status', ['held', 'payable']);
}

export async function endAmbassador(ambassadorId: string): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('ambassadors')
    .update({
      status: 'ended',
      ended_at: now,
      updated_at: now,
    })
    .eq('id', ambassadorId)
    .eq('status', 'active');

  if (error) throw new Error(error.message);

  await supabaseAdmin
    .from('ambassador_codes')
    .update({ is_active: false, updated_at: now })
    .eq('ambassador_id', ambassadorId);
}
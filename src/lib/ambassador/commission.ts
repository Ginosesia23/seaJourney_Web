import { addDays } from 'date-fns';

import { supabaseAdmin } from '@/lib/supabaseAdmin';

function money2(n: number): number {
  return Math.round(n * 100) / 100;
}

type AttributionRow = {
  id: string;
  user_id: string;
  ambassador_id: string;
  code_id: string;
  attributed_at: string;
  commission_eligible: boolean;
  ambassadors: {
    id: string;
    status: string;
    commission_rate: number | string;
    hold_days: number;
    attribution_window_days: number;
    max_paid_months: number;
  } | null;
};

/**
 * Accrue commission for a paid Stripe invoice (subscription cycle with amount_paid > 0).
 * Idempotent on stripe_invoice_id.
 */
export async function accrueCommissionFromInvoice(opts: {
  userId: string;
  stripeInvoiceId: string;
  stripePaymentIntentId?: string | null;
  /** Amount charged in major currency units (e.g. 9.99). */
  amountPaidMajor: number;
  invoicePaidAt: Date;
  currency?: string;
}): Promise<{ accrued: boolean; reason?: string; eventId?: string }> {
  if (!opts.stripeInvoiceId) {
    return { accrued: false, reason: 'missing_invoice_id' };
  }
  if (!(opts.amountPaidMajor > 0)) {
    return { accrued: false, reason: 'zero_amount' };
  }

  const currency = (opts.currency || 'gbp').toLowerCase();
  if (currency !== 'gbp') {
    // Program is GBP-denominated; still record using converted-as-is major units if non-GBP
    // but log for visibility.
    console.warn('[ambassador] invoice currency is not GBP:', currency, opts.stripeInvoiceId);
  }

  const { data: existing } = await supabaseAdmin
    .from('ambassador_commission_events')
    .select('id')
    .eq('stripe_invoice_id', opts.stripeInvoiceId)
    .maybeSingle();
  if (existing) {
    return { accrued: false, reason: 'already_accrued', eventId: existing.id as string };
  }

  const { data: attr, error: attrErr } = await supabaseAdmin
    .from('ambassador_attributions')
    .select(
      'id, user_id, ambassador_id, code_id, attributed_at, commission_eligible, ambassadors(id, status, commission_rate, hold_days, attribution_window_days, max_paid_months)',
    )
    .eq('user_id', opts.userId)
    .maybeSingle();

  if (attrErr) {
    console.error('[ambassador] attribution lookup', attrErr);
    return { accrued: false, reason: 'attribution_query_failed' };
  }
  if (!attr) {
    return { accrued: false, reason: 'no_attribution' };
  }

  const row = attr as unknown as AttributionRow;
  const amb = row.ambassadors;
  if (!amb) {
    return { accrued: false, reason: 'ambassador_missing' };
  }
  if (amb.status === 'forfeited') {
    return { accrued: false, reason: 'ambassador_forfeited' };
  }

  const rate = Number(amb.commission_rate);
  const holdDays = Number(amb.hold_days);
  const windowDays = Number(amb.attribution_window_days);
  const maxMonths = Number(amb.max_paid_months);

  let eligible = Boolean(row.commission_eligible);
  if (!eligible) {
    const attributedAt = new Date(row.attributed_at).getTime();
    const windowMs = windowDays * 24 * 60 * 60 * 1000;
    if (opts.invoicePaidAt.getTime() > attributedAt + windowMs) {
      return { accrued: false, reason: 'outside_attribution_window' };
    }
    const { error: eligErr } = await supabaseAdmin
      .from('ambassador_attributions')
      .update({
        commission_eligible: true,
        commission_eligible_at: opts.invoicePaidAt.toISOString(),
      })
      .eq('id', row.id);
    if (eligErr) {
      console.error('[ambassador] mark eligible', eligErr);
      return { accrued: false, reason: 'eligible_update_failed' };
    }
    eligible = true;
  }

  const { count, error: countErr } = await supabaseAdmin
    .from('ambassador_commission_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', opts.userId)
    .neq('status', 'clawed_back');

  if (countErr) {
    console.error('[ambassador] month index count', countErr);
    return { accrued: false, reason: 'count_failed' };
  }

  const paidMonthIndex = (count || 0) + 1;
  if (paidMonthIndex > maxMonths) {
    return { accrued: false, reason: 'max_paid_months' };
  }

  const commissionGbp = money2(opts.amountPaidMajor * rate);
  const holdUntil = addDays(opts.invoicePaidAt, holdDays);

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from('ambassador_commission_events')
    .insert({
      ambassador_id: row.ambassador_id,
      user_id: opts.userId,
      attribution_id: row.id,
      stripe_invoice_id: opts.stripeInvoiceId,
      stripe_payment_intent_id: opts.stripePaymentIntentId || null,
      gross_gbp: money2(opts.amountPaidMajor),
      commission_gbp: commissionGbp,
      commission_rate: rate,
      paid_month_index: paidMonthIndex,
      status: 'held',
      invoice_paid_at: opts.invoicePaidAt.toISOString(),
      hold_until: holdUntil.toISOString(),
    })
    .select('id')
    .maybeSingle();

  if (insErr) {
    if (insErr.code === '23505') {
      return { accrued: false, reason: 'already_accrued' };
    }
    console.error('[ambassador] insert commission', insErr);
    return { accrued: false, reason: 'insert_failed' };
  }

  return { accrued: true, eventId: (inserted as { id?: string } | null)?.id };
}

/** Claw back commission for a Stripe invoice (refund / chargeback). */
export async function clawbackCommissionForInvoice(
  stripeInvoiceId: string,
): Promise<{ clawed: boolean; reason?: string }> {
  if (!stripeInvoiceId) return { clawed: false, reason: 'missing_invoice_id' };

  const { data: event, error } = await supabaseAdmin
    .from('ambassador_commission_events')
    .select('id, status, payout_id')
    .eq('stripe_invoice_id', stripeInvoiceId)
    .maybeSingle();

  if (error) {
    console.error('[ambassador] clawback lookup', error);
    return { clawed: false, reason: 'lookup_failed' };
  }
  if (!event) return { clawed: false, reason: 'no_event' };

  const status = event.status as string;
  if (status === 'clawed_back' || status === 'forfeited') {
    return { clawed: false, reason: 'already_final' };
  }

  // If already attached to a pending payout, detach; if payout already sent, still mark clawed for audit.
  const { error: updErr } = await supabaseAdmin
    .from('ambassador_commission_events')
    .update({
      status: 'clawed_back',
      clawed_back_at: new Date().toISOString(),
      payout_id: null,
    })
    .eq('id', event.id);

  if (updErr) {
    console.error('[ambassador] clawback update', updErr);
    return { clawed: false, reason: 'update_failed' };
  }

  return { clawed: true };
}

/** Promote held → payable when hold_until has passed (non-forfeited ambassadors). */
export async function releaseHeldCommissions(): Promise<{ released: number }> {
  const nowIso = new Date().toISOString();

  const { data: held, error } = await supabaseAdmin
    .from('ambassador_commission_events')
    .select('id, ambassador_id, ambassadors!inner(status)')
    .eq('status', 'held')
    .lte('hold_until', nowIso)
    .limit(500);

  if (error) {
    console.error('[ambassador] release held query', error);
    return { released: 0 };
  }

  const ids = (held || [])
    .filter((row) => {
      const amb = (row as { ambassadors?: { status?: string } }).ambassadors;
      return amb?.status !== 'forfeited';
    })
    .map((row) => row.id as string);

  if (ids.length === 0) return { released: 0 };

  const { error: updErr } = await supabaseAdmin
    .from('ambassador_commission_events')
    .update({ status: 'payable' })
    .in('id', ids)
    .eq('status', 'held');

  if (updErr) {
    console.error('[ambassador] release held update', updErr);
    return { released: 0 };
  }

  return { released: ids.length };
}
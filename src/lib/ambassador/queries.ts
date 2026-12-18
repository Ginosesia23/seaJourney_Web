import { format, startOfMonth } from 'date-fns';

import { supabaseAdmin } from '@/lib/supabaseAdmin';

import type {
  Ambassador,
  AmbassadorBalances,
  AmbassadorCode,
  AmbassadorListItem,
  AmbassadorStatus,
} from './types';
import { mapAmbassadorCodeRow } from './redeem';

function n(v: unknown): number {
  const x = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

export function mapAmbassadorRow(row: Record<string, unknown>): Ambassador {
  return {
    id: row.id as string,
    name: row.name as string,
    email: row.email as string,
    userId: (row.user_id as string | null) ?? null,
    paymentNotes: (row.payment_notes as string | null) ?? null,
    status: row.status as AmbassadorStatus,
    endedAt: (row.ended_at as string | null) ?? null,
    forfeitReason: (row.forfeit_reason as string | null) ?? null,
    commissionRate: n(row.commission_rate),
    payoutMinimumGbp: n(row.payout_minimum_gbp),
    holdDays: n(row.hold_days),
    attributionWindowDays: n(row.attribution_window_days),
    maxPaidMonths: n(row.max_paid_months),
    notes: (row.notes as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export async function getAmbassadorBalances(ambassadorId: string): Promise<AmbassadorBalances> {
  const { data, error } = await supabaseAdmin
    .from('ambassador_commission_events')
    .select('status, commission_gbp')
    .eq('ambassador_id', ambassadorId);

  if (error) {
    console.error('[ambassador] balances', error);
    return { heldGbp: 0, payableGbp: 0, lifetimePaidGbp: 0, clawedBackGbp: 0 };
  }

  let heldGbp = 0;
  let payableGbp = 0;
  let lifetimePaidGbp = 0;
  let clawedBackGbp = 0;
  for (const row of data || []) {
    const amt = n(row.commission_gbp);
    switch (row.status) {
      case 'held':
        heldGbp += amt;
        break;
      case 'payable':
        payableGbp += amt;
        break;
      case 'paid':
        lifetimePaidGbp += amt;
        break;
      case 'clawed_back':
        clawedBackGbp += amt;
        break;
      default:
        break;
    }
  }
  return {
    heldGbp: Math.round(heldGbp * 100) / 100,
    payableGbp: Math.round(payableGbp * 100) / 100,
    lifetimePaidGbp: Math.round(lifetimePaidGbp * 100) / 100,
    clawedBackGbp: Math.round(clawedBackGbp * 100) / 100,
  };
}

export async function listAmbassadors(): Promise<AmbassadorListItem[]> {
  const { data: ambassadors, error } = await supabaseAdmin
    .from('ambassadors')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);

  const { data: codes } = await supabaseAdmin.from('ambassador_codes').select('*');
  const codesByAmb = new Map<string, AmbassadorCode[]>();
  for (const c of codes || []) {
    const mapped = mapAmbassadorCodeRow(c as Record<string, unknown>);
    const list = codesByAmb.get(mapped.ambassadorId) || [];
    list.push(mapped);
    codesByAmb.set(mapped.ambassadorId, list);
  }

  const monthStart = format(startOfMonth(new Date()), "yyyy-MM-dd'T'00:00:00.000'Z'");

  const items: AmbassadorListItem[] = [];
  for (const row of ambassadors || []) {
    const amb = mapAmbassadorRow(row as Record<string, unknown>);
    const balances = await getAmbassadorBalances(amb.id);

    const { count: mtdSignups } = await supabaseAdmin
      .from('ambassador_attributions')
      .select('id', { count: 'exact', head: true })
      .eq('ambassador_id', amb.id)
      .gte('attributed_at', monthStart);

    const { count: attributedTotal } = await supabaseAdmin
      .from('ambassador_attributions')
      .select('id', { count: 'exact', head: true })
      .eq('ambassador_id', amb.id);

    const { count: convertedPaid } = await supabaseAdmin
      .from('ambassador_attributions')
      .select('id', { count: 'exact', head: true })
      .eq('ambassador_id', amb.id)
      .eq('commission_eligible', true);

    items.push({
      ...amb,
      codes: codesByAmb.get(amb.id) || [],
      mtdSignups: mtdSignups || 0,
      heldBalanceGbp: balances.heldGbp,
      payableBalanceGbp: balances.payableGbp,
      lifetimePaidGbp: balances.lifetimePaidGbp,
      attributedTotal: attributedTotal || 0,
      convertedPaid: convertedPaid || 0,
    });
  }

  return items;
}

export async function getAmbassadorDetail(id: string) {
  const { data: row, error } = await supabaseAdmin
    .from('ambassadors')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!row) return null;

  const amb = mapAmbassadorRow(row as Record<string, unknown>);
  const balances = await getAmbassadorBalances(id);

  const { data: codes } = await supabaseAdmin
    .from('ambassador_codes')
    .select('*')
    .eq('ambassador_id', id)
    .order('created_at', { ascending: false });

  const { data: attributions } = await supabaseAdmin
    .from('ambassador_attributions')
    .select(
      'id, user_id, code_id, attributed_at, trial_period_end, commission_eligible, commission_eligible_at',
    )
    .eq('ambassador_id', id)
    .order('attributed_at', { ascending: false })
    .limit(500);

  const userIds = (attributions || []).map((a) => a.user_id as string);
  const usersById = new Map<
    string,
    {
      email: string | null;
      firstName: string | null;
      lastName: string | null;
      subscriptionStatus: string | null;
      stripeSubscriptionId: string | null;
    }
  >();

  if (userIds.length > 0) {
    const { data: users } = await supabaseAdmin
      .from('users')
      .select('id, email, first_name, last_name, subscription_status, stripe_subscription_id')
      .in('id', userIds);
    for (const u of users || []) {
      usersById.set(u.id as string, {
        email: (u.email as string | null) ?? null,
        firstName: (u.first_name as string | null) ?? null,
        lastName: (u.last_name as string | null) ?? null,
        subscriptionStatus: (u.subscription_status as string | null) ?? null,
        stripeSubscriptionId: (u.stripe_subscription_id as string | null) ?? null,
      });
    }
  }

  const codeById = new Map(
    (codes || []).map((c) => [c.id as string, mapAmbassadorCodeRow(c as Record<string, unknown>)]),
  );

  const { data: events } = await supabaseAdmin
    .from('ambassador_commission_events')
    .select('*')
    .eq('ambassador_id', id)
    .order('invoice_paid_at', { ascending: false })
    .limit(500);

  const { data: payouts } = await supabaseAdmin
    .from('ambassador_payouts')
    .select('*')
    .eq('ambassador_id', id)
    .order('created_at', { ascending: false })
    .limit(100);

  const monthStart = format(startOfMonth(new Date()), "yyyy-MM-dd'T'00:00:00.000'Z'");
  const { count: mtdSignups } = await supabaseAdmin
    .from('ambassador_attributions')
    .select('id', { count: 'exact', head: true })
    .eq('ambassador_id', id)
    .gte('attributed_at', monthStart);

  const inTrial = (attributions || []).filter((a) => {
    if (a.commission_eligible) return false;
    if (!a.trial_period_end) return false;
    return new Date(a.trial_period_end as string).getTime() > Date.now();
  }).length;

  return {
    ambassador: amb,
    balances,
    codes: (codes || []).map((c) => mapAmbassadorCodeRow(c as Record<string, unknown>)),
    funnel: {
      attributed: attributions?.length || 0,
      inTrial,
      convertedPaid: (attributions || []).filter((a) => a.commission_eligible).length,
      mtdSignups: mtdSignups || 0,
    },
    attributions: (attributions || []).map((a) => {
      const u = usersById.get(a.user_id as string);
      const code = codeById.get(a.code_id as string);
      return {
        id: a.id as string,
        userId: a.user_id as string,
        email: u?.email ?? null,
        name: [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.email || '—',
        code: code?.code ?? null,
        attributedAt: a.attributed_at as string,
        trialPeriodEnd: (a.trial_period_end as string | null) ?? null,
        commissionEligible: Boolean(a.commission_eligible),
        commissionEligibleAt: (a.commission_eligible_at as string | null) ?? null,
        subscriptionStatus: u?.subscriptionStatus ?? null,
        hasStripeSub: Boolean(u?.stripeSubscriptionId),
      };
    }),
    events: (events || []).map((e) => ({
      id: e.id as string,
      userId: e.user_id as string,
      stripeInvoiceId: e.stripe_invoice_id as string,
      grossGbp: n(e.gross_gbp),
      commissionGbp: n(e.commission_gbp),
      paidMonthIndex: n(e.paid_month_index),
      status: e.status as string,
      invoicePaidAt: e.invoice_paid_at as string,
      holdUntil: e.hold_until as string,
      payoutId: (e.payout_id as string | null) ?? null,
    })),
    payouts: (payouts || []).map((p) => ({
      id: p.id as string,
      periodLabel: p.period_label as string,
      amountGbp: n(p.amount_gbp),
      status: p.status as string,
      proofSentAt: (p.proof_sent_at as string | null) ?? null,
      sentAt: (p.sent_at as string | null) ?? null,
      createdAt: p.created_at as string,
      proofPayload: p.proof_payload,
    })),
  };
}

export async function listRecentAttributions(opts?: { q?: string; limit?: number }) {
  const limit = opts?.limit ?? 100;
  const { data, error } = await supabaseAdmin
    .from('ambassador_attributions')
    .select(
      'id, user_id, ambassador_id, code_id, attributed_at, trial_period_end, commission_eligible, ambassadors(name), ambassador_codes(code)',
    )
    .order('attributed_at', { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);

  const userIds = (data || []).map((a) => a.user_id as string);
  const usersById = new Map<string, { email: string | null; firstName: string | null; lastName: string | null }>();
  if (userIds.length) {
    const { data: users } = await supabaseAdmin
      .from('users')
      .select('id, email, first_name, last_name')
      .in('id', userIds);
    for (const u of users || []) {
      usersById.set(u.id as string, {
        email: (u.email as string | null) ?? null,
        firstName: (u.first_name as string | null) ?? null,
        lastName: (u.last_name as string | null) ?? null,
      });
    }
  }

  let rows = (data || []).map((a) => {
    const u = usersById.get(a.user_id as string);
    const amb = (a as { ambassadors?: { name?: string } }).ambassadors;
    const code = (a as { ambassador_codes?: { code?: string } }).ambassador_codes;
    return {
      id: a.id as string,
      userId: a.user_id as string,
      email: u?.email ?? null,
      name: [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.email || '—',
      ambassadorId: a.ambassador_id as string,
      ambassadorName: amb?.name ?? '—',
      code: code?.code ?? null,
      attributedAt: a.attributed_at as string,
      trialPeriodEnd: (a.trial_period_end as string | null) ?? null,
      commissionEligible: Boolean(a.commission_eligible),
    };
  });

  const q = (opts?.q || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter(
      (r) =>
        r.email?.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.code?.toLowerCase().includes(q) ||
        r.ambassadorName.toLowerCase().includes(q),
    );
  }

  return rows;
}
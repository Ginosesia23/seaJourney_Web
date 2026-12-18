import { format, startOfMonth, subMonths } from 'date-fns';

import { supabaseAdmin } from '@/lib/supabaseAdmin';

import { getAmbassadorBalances, mapAmbassadorRow } from './queries';
import { mapAmbassadorCodeRow } from './redeem';
import type { AmbassadorPortalSummary } from './types';

function money2(n: number): number {
  return Math.round(n * 100) / 100;
}

function monthKey(iso: string): string {
  return format(new Date(iso), 'yyyy-MM');
}

/**
 * Aggregate-only ambassador dashboard for the linked crew account.
 * Never includes referred user emails, names, or invoice subscriber details.
 */
export async function getAmbassadorPortalForUserId(
  userId: string,
): Promise<AmbassadorPortalSummary | null> {
  const { data: row, error } = await supabaseAdmin
    .from('ambassadors')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!row) return null;

  const amb = mapAmbassadorRow(row as Record<string, unknown>);
  const balances = await getAmbassadorBalances(amb.id);

  const { data: codes } = await supabaseAdmin
    .from('ambassador_codes')
    .select('*')
    .eq('ambassador_id', amb.id)
    .order('created_at', { ascending: false });

  const monthStart = startOfMonth(new Date()).toISOString();
  const historyStart = startOfMonth(subMonths(new Date(), 11)).toISOString();

  const [
    { count: signupsTotal },
    { count: signupsThisMonth },
    { count: convertedPaid },
    { data: recentAttrs },
    { data: events },
    { data: payouts },
  ] = await Promise.all([
    supabaseAdmin
      .from('ambassador_attributions')
      .select('id', { count: 'exact', head: true })
      .eq('ambassador_id', amb.id),
    supabaseAdmin
      .from('ambassador_attributions')
      .select('id', { count: 'exact', head: true })
      .eq('ambassador_id', amb.id)
      .gte('attributed_at', monthStart),
    supabaseAdmin
      .from('ambassador_attributions')
      .select('id', { count: 'exact', head: true })
      .eq('ambassador_id', amb.id)
      .eq('commission_eligible', true),
    supabaseAdmin
      .from('ambassador_attributions')
      .select('attributed_at')
      .eq('ambassador_id', amb.id)
      .gte('attributed_at', historyStart),
    supabaseAdmin
      .from('ambassador_commission_events')
      .select('commission_gbp, status, invoice_paid_at')
      .eq('ambassador_id', amb.id)
      .gte('invoice_paid_at', historyStart)
      .neq('status', 'forfeited'),
    supabaseAdmin
      .from('ambassador_payouts')
      .select('period_label, amount_gbp, status, sent_at, created_at, proof_sent_at')
      .eq('ambassador_id', amb.id)
      .order('created_at', { ascending: false })
      .limit(24),
  ]);

  const signupByMonth = new Map<string, number>();
  for (const a of recentAttrs || []) {
    const key = monthKey(a.attributed_at as string);
    signupByMonth.set(key, (signupByMonth.get(key) || 0) + 1);
  }

  const accruedByMonth = new Map<string, number>();
  for (const e of events || []) {
    if (e.status === 'clawed_back') continue;
    const key = monthKey(e.invoice_paid_at as string);
    accruedByMonth.set(key, money2((accruedByMonth.get(key) || 0) + Number(e.commission_gbp || 0)));
  }

  // Only months with at least one code redemption (signup), newest first.
  const months: AmbassadorPortalSummary['months'] = Array.from(signupByMonth.keys())
    .sort((a, b) => b.localeCompare(a))
    .map((key) => {
      const [y, m] = key.split('-').map(Number);
      const d = new Date(y, m - 1, 1);
      return {
        month: key,
        label: format(d, 'MMM yyyy'),
        signups: signupByMonth.get(key) || 0,
        accruedGbp: accruedByMonth.get(key) || 0,
      };
    });

  const needsMoreGbp = money2(Math.max(0, amb.payoutMinimumGbp - balances.payableGbp));
  const willPayout =
    amb.status !== 'forfeited' && balances.payableGbp >= amb.payoutMinimumGbp;

  let rolloverMessage: string;
  if (amb.status === 'forfeited') {
    rolloverMessage = 'This ambassador agreement was forfeited. Unpaid balances are frozen.';
  } else if (balances.payableGbp <= 0 && balances.heldGbp <= 0) {
    rolloverMessage =
      'No payable balance yet. Commission appears here after referred subscriptions pay and the hold period ends.';
  } else if (willPayout) {
    rolloverMessage = `Payable balance is at or above ${amb.payoutMinimumGbp.toFixed(2)} GBP — eligible for the next payout run.`;
  } else {
    rolloverMessage = `Payable balance is under the ${amb.payoutMinimumGbp.toFixed(2)} GBP minimum, so it rolls into next month until the threshold is reached.`;
  }

  return {
    name: amb.name,
    status: amb.status,
    commissionRate: amb.commissionRate,
    payoutMinimumGbp: amb.payoutMinimumGbp,
    holdDays: amb.holdDays,
    codes: (codes || []).map((c) => {
      const mapped = mapAmbassadorCodeRow(c as Record<string, unknown>);
      return {
        code: mapped.code,
        isActive: mapped.isActive,
      };
    }),
    totals: {
      signupsTotal: signupsTotal || 0,
      signupsThisMonth: signupsThisMonth || 0,
      convertedPaid: convertedPaid || 0,
      heldGbp: balances.heldGbp,
      payableGbp: balances.payableGbp,
      lifetimePaidGbp: balances.lifetimePaidGbp,
    },
    months,
    rollover: {
      payableGbp: balances.payableGbp,
      heldGbp: balances.heldGbp,
      minimumGbp: amb.payoutMinimumGbp,
      needsMoreGbp,
      willPayout,
      message: rolloverMessage,
    },
    recentPayouts: (payouts || []).map((p) => ({
      periodLabel: p.period_label as string,
      amountGbp: Number(p.amount_gbp || 0),
      status: p.status as string,
      createdAt: p.created_at as string,
      sentAt: (p.sent_at as string | null) ?? null,
      proofSentAt: (p.proof_sent_at as string | null) ?? null,
    })),
  };
}

export async function userIsLinkedAmbassador(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('ambassadors')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    if (/does not exist|42P01/i.test(error.message)) return false;
    console.warn('[ambassador] link check', error.message);
    return false;
  }
  return Boolean(data?.id);
}
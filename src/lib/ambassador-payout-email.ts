import { format, parseISO } from 'date-fns';
import { Resend } from 'resend';

import { EMAIL_PRIMARY_BLUE } from '@/lib/email-colors';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import type { AmbassadorProofPayload } from '@/lib/ambassador/types';

const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;

const FROM_EMAIL =
  process.env.BILLING_FROM_EMAIL || 'SeaJourney <team@seajourney.co.uk>';
const ADMIN_BCC =
  process.env.AMBASSADOR_PAYOUT_BCC_EMAIL ||
  process.env.PARTNER_APPLICATION_TO_EMAIL ||
  process.env.SUPPORT_EMAIL ||
  null;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function money(n: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 2,
  }).format(n);
}

function buildHtml(payload: AmbassadorProofPayload): string {
  const rows = payload.lineItems
    .map(
      (line) => `
      <tr>
        <td style="padding:8px;border-bottom:1px solid #eee;">${escapeHtml(
          format(parseISO(line.invoicePaidAt), 'd MMM yyyy'),
        )}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;">${escapeHtml(line.subscriberEmail)}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:center;">${line.paidMonthIndex}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;">${money(line.grossGbp)}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;">${money(line.commissionGbp)}</td>
      </tr>`,
    )
    .join('');

  return `
    <div style="font-family:Arial,sans-serif;line-height:1.5;color:#111;max-width:640px;">
      <h2 style="margin:0 0 8px;">SeaJourney ambassador payout statement</h2>
      <p style="margin:0 0 16px;color:#555;">Period <b>${escapeHtml(payload.periodLabel)}</b></p>
      <p>Hi ${escapeHtml(payload.ambassadorName)},</p>
      <p>
        Here is your commission statement for this payout.
        Total payable: <b>${money(payload.amountGbp)}</b>
      </p>
      <p style="color:#555;font-size:14px;">
        Attributed signups: ${payload.signupCount}
        · Paid conversions: ${payload.paidSubscriberCount}
        · Commission lines: ${payload.lineItems.length}
      </p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:16px;">
        <thead>
          <tr style="background:#f5f5f5;text-align:left;">
            <th style="padding:8px;">Invoice date</th>
            <th style="padding:8px;">Subscriber</th>
            <th style="padding:8px;text-align:center;">Month #</th>
            <th style="padding:8px;text-align:right;">Paid</th>
            <th style="padding:8px;text-align:right;">Commission</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin-top:24px;">
        <span style="display:inline-block;padding:12px 20px;background:${EMAIL_PRIMARY_BLUE};color:#fff;border-radius:8px;">
          Total ${money(payload.amountGbp)}
        </span>
      </p>
      <p style="color:#777;font-size:12px;margin-top:24px;">
        Commission is 25% of the subscription price actually paid for up to 12 paid months per referred subscriber,
        after a 30-day hold. This email is your payout proof for records.
      </p>
    </div>
  `;
}

export async function sendAmbassadorPayoutProofEmail(
  payoutId: string,
): Promise<{ success: boolean; error?: string }> {
  if (!resend) {
    return { success: false, error: 'Resend not configured' };
  }

  const { data: payout, error } = await supabaseAdmin
    .from('ambassador_payouts')
    .select('id, ambassador_id, amount_gbp, period_label, proof_payload, status')
    .eq('id', payoutId)
    .maybeSingle();

  if (error || !payout) {
    return { success: false, error: error?.message || 'Payout not found' };
  }

  const payload = payout.proof_payload as AmbassadorProofPayload | null;
  if (!payload?.ambassadorEmail) {
    return { success: false, error: 'Payout has no proof payload' };
  }

  try {
    const { error: sendErr } = await resend.emails.send({
      from: FROM_EMAIL,
      to: [payload.ambassadorEmail],
      ...(ADMIN_BCC ? { bcc: [ADMIN_BCC] } : {}),
      subject: `SeaJourney ambassador payout — ${payload.periodLabel} — ${money(Number(payout.amount_gbp))}`,
      html: buildHtml(payload),
    });

    if (sendErr) {
      return { success: false, error: sendErr.message || 'Send failed' };
    }

    await supabaseAdmin
      .from('ambassador_payouts')
      .update({ proof_sent_at: new Date().toISOString() })
      .eq('id', payoutId);

    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Send failed',
    };
  }
}
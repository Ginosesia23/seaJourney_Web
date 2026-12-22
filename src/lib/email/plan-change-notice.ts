/**
 * Admin plan-change notice: from/to catalog, difference copy, and email HTML.
 */

import { EMAIL_PRIMARY_BLUE } from '@/lib/email-colors';
import {
  CREW_FREE_FEATURES,
  CREW_LIMITED_FEATURES,
  CREW_PAID_FEATURES,
  CREW_PAID_MONTHLY_GBP,
} from '@/lib/crew-plans';
import { FALLBACK_TIER_PRICING_GBP } from '@/lib/subscription-tier-pricing';
import {
  VESSEL_PLAN_PRICING,
  VESSEL_PLUS_EXTRA_FEATURES,
  VESSEL_STANDARD_FEATURES,
} from '@/lib/vessel-plans';

const SITE_URL = process.env.SITE_URL || 'https://www.seajourney.co.uk';

export type PlanChangeNoticeKey =
  | 'crew_free'
  | 'crew_limited'
  | 'crew_standard'
  | 'crew_premium_legacy'
  | 'crew_paid'
  | 'crew_professional'
  | 'vessel_standard'
  | 'vessel_plus'
  | 'vessel_lite'
  | 'vessel_basic'
  | 'vessel_pro'
  | 'vessel_fleet';

export type PlanChangeNoticeTiming = 'already_applied' | 'next_billing';

export type PlanChangeNoticePlan = {
  key: PlanChangeNoticeKey;
  label: string;
  group: 'crew' | 'vessel';
  monthlyGbp: number;
  annualGbp?: number;
  seatMonthlyGbp?: number;
  features: string[];
  summary: string;
};

const CREW_STANDARD_FEATURES = [
  'Manual sea-time logging and calendar',
  'Crew records and testimonials',
  'Personal AIS history and live tracking',
  'Passage logbook and exports',
];

const CREW_PROFESSIONAL_FEATURES = [
  ...CREW_PAID_FEATURES,
  'Priority support',
];

export const PLAN_CHANGE_NOTICE_PLANS: PlanChangeNoticePlan[] = [
  {
    key: 'crew_free',
    label: 'Crew Free',
    group: 'crew',
    monthlyGbp: 0,
    features: CREW_FREE_FEATURES,
    summary: 'Manual logging and online crew records.',
  },
  {
    key: 'crew_limited',
    label: 'Crew Limited',
    group: 'crew',
    monthlyGbp: 0,
    features: CREW_LIMITED_FEATURES,
    summary: 'Limited app until a vessel plan covers the seat.',
  },
  {
    key: 'crew_standard',
    label: 'Crew Standard (legacy)',
    group: 'crew',
    monthlyGbp: FALLBACK_TIER_PRICING_GBP.standard,
    features: CREW_STANDARD_FEATURES,
    summary: 'Grandfathered crew plan kept until the subscription is changed.',
  },
  {
    key: 'crew_premium_legacy',
    label: 'Crew Premium (legacy)',
    group: 'crew',
    monthlyGbp: 9.99,
    features: CREW_PAID_FEATURES,
    summary: 'Previous crew Premium plan with all app features.',
  },
  {
    key: 'crew_paid',
    label: 'Crew Paid',
    group: 'crew',
    monthlyGbp: CREW_PAID_MONTHLY_GBP,
    features: CREW_PAID_FEATURES,
    summary: 'Current crew plan with all app features.',
  },
  {
    key: 'crew_professional',
    label: 'Crew Professional (legacy)',
    group: 'crew',
    monthlyGbp: FALLBACK_TIER_PRICING_GBP.professional,
    features: CREW_PROFESSIONAL_FEATURES,
    summary: 'Grandfathered professional crew plan.',
  },
  {
    key: 'vessel_standard',
    label: 'SeaJourney Standard',
    group: 'vessel',
    monthlyGbp: VESSEL_PLAN_PRICING.vessel_standard.monthlyGbp,
    annualGbp: VESSEL_PLAN_PRICING.vessel_standard.annualGbp,
    seatMonthlyGbp: VESSEL_PLAN_PRICING.vessel_standard.seatMonthlyGbp,
    features: VESSEL_STANDARD_FEATURES,
    summary: 'All vessel features, with the same crew app for every covered crew member.',
  },
  {
    key: 'vessel_plus',
    label: 'SeaJourney Plus',
    group: 'vessel',
    monthlyGbp: VESSEL_PLAN_PRICING.vessel_plus.monthlyGbp,
    annualGbp: VESSEL_PLAN_PRICING.vessel_plus.annualGbp,
    seatMonthlyGbp: VESSEL_PLAN_PRICING.vessel_plus.seatMonthlyGbp,
    features: [...VESSEL_STANDARD_FEATURES, ...VESSEL_PLUS_EXTRA_FEATURES],
    summary: 'Everything in SeaJourney Standard, plus AIS history import and vessel team roles.',
  },
  {
    key: 'vessel_lite',
    label: 'Vessel Standard (legacy)',
    group: 'vessel',
    monthlyGbp: FALLBACK_TIER_PRICING_GBP.vessel_lite,
    features: VESSEL_STANDARD_FEATURES,
    summary: 'Legacy vessel Standard plan.',
  },
  {
    key: 'vessel_basic',
    label: 'Vessel Premium (legacy)',
    group: 'vessel',
    monthlyGbp: FALLBACK_TIER_PRICING_GBP.vessel_basic,
    features: [...VESSEL_STANDARD_FEATURES, ...VESSEL_PLUS_EXTRA_FEATURES],
    summary: 'Legacy Vessel Premium plan, now replaced by SeaJourney Plus.',
  },
  {
    key: 'vessel_pro',
    label: 'Vessel Professional (legacy)',
    group: 'vessel',
    monthlyGbp: FALLBACK_TIER_PRICING_GBP.vessel_pro,
    features: [...VESSEL_STANDARD_FEATURES, ...VESSEL_PLUS_EXTRA_FEATURES],
    summary: 'Legacy vessel Professional plan.',
  },
  {
    key: 'vessel_fleet',
    label: 'Vessel Fleet (legacy)',
    group: 'vessel',
    monthlyGbp: FALLBACK_TIER_PRICING_GBP.vessel_fleet,
    features: [...VESSEL_STANDARD_FEATURES, ...VESSEL_PLUS_EXTRA_FEATURES],
    summary: 'Legacy vessel Fleet plan.',
  },
];

const PLAN_BY_KEY = new Map(PLAN_CHANGE_NOTICE_PLANS.map((plan) => [plan.key, plan]));

export function getPlanChangeNoticePlan(
  key: string | null | undefined,
): PlanChangeNoticePlan | null {
  if (!key) return null;
  return PLAN_BY_KEY.get(key as PlanChangeNoticeKey) ?? null;
}

export function noticeKeyForCurrentTier(
  tier: string | null | undefined,
  role?: string | null,
): PlanChangeNoticeKey | null {
  const value = (tier || '').toLowerCase().trim();
  if (role === 'vessel' || value.startsWith('vessel_')) {
    if (value === 'vessel_plus') return 'vessel_plus';
    if (value === 'vessel_standard') return 'vessel_standard';
    if (value === 'vessel_lite') return 'vessel_lite';
    if (value === 'vessel_basic') return 'vessel_basic';
    if (value === 'vessel_pro') return 'vessel_pro';
    if (value === 'vessel_fleet') return 'vessel_fleet';
    if (value === 'free') return null;
  }
  if (value === 'premium') return 'crew_paid';
  if (value === 'standard') return 'crew_standard';
  if (value === 'professional' || value === 'pro') return 'crew_professional';
  if (value === 'crew_limited') return 'crew_limited';
  if (value === 'free' || !value) return 'crew_free';
  return null;
}

function gbp(amount: number): string {
  return `£${amount.toFixed(2)}`;
}

function uniqueFeatures(features: string[]): string[] {
  return [...new Set(features.map((item) => item.trim()).filter(Boolean))];
}

export type PlanChangeNoticeDraft = {
  fromKey: PlanChangeNoticeKey;
  toKey: PlanChangeNoticeKey;
  timing?: PlanChangeNoticeTiming;
  effectiveDate?: string | null;
  extraNote?: string | null;
  firstName?: string | null;
};

export type PlanChangeNoticeContent = {
  subject: string;
  from: PlanChangeNoticePlan;
  to: PlanChangeNoticePlan;
  priceLine: string;
  differenceLines: string[];
  addedFeatures: string[];
  removedFeatures: string[];
  keptFeatures: string[];
  html: string;
};

function formatDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function buildPlanChangeNotice(
  draft: PlanChangeNoticeDraft,
): PlanChangeNoticeContent {
  const from = getPlanChangeNoticePlan(draft.fromKey);
  const to = getPlanChangeNoticePlan(draft.toKey);
  if (!from || !to) {
    throw new Error('Choose a valid previous plan and new plan');
  }
  if (from.key === to.key) {
    throw new Error('Choose two different plans');
  }

  const fromFeatures = uniqueFeatures(from.features);
  const toFeatures = uniqueFeatures(to.features);
  const addedFeatures = toFeatures.filter((item) => !fromFeatures.includes(item));
  const removedFeatures = fromFeatures.filter((item) => !toFeatures.includes(item));
  const keptFeatures = toFeatures.filter((item) => fromFeatures.includes(item));

  const monthlyDelta = Math.round((to.monthlyGbp - from.monthlyGbp) * 100) / 100;
  let priceLine = `The plan price changes from ${gbp(from.monthlyGbp)} to ${gbp(to.monthlyGbp)} per month.`;
  if (monthlyDelta === 0) {
    priceLine = `The monthly price stays ${gbp(to.monthlyGbp)}.`;
  } else if (monthlyDelta < 0) {
    priceLine = `The monthly price goes down from ${gbp(from.monthlyGbp)} to ${gbp(to.monthlyGbp)}, a saving of ${gbp(Math.abs(monthlyDelta))} each month.`;
  } else {
    priceLine = `The monthly price goes up from ${gbp(from.monthlyGbp)} to ${gbp(to.monthlyGbp)}.`;
  }

  if (from.seatMonthlyGbp != null || to.seatMonthlyGbp != null) {
    const fromSeat = from.seatMonthlyGbp ?? 0;
    const toSeat = to.seatMonthlyGbp ?? 0;
    if (fromSeat !== toSeat) {
      priceLine += ` Crew seats change from ${gbp(fromSeat)} to ${gbp(toSeat)} per crew member each month.`;
    }
  }

  const timing = draft.timing === 'next_billing' ? 'next_billing' : 'already_applied';
  const dateLabel = formatDate(draft.effectiveDate);
  const timingLine =
    timing === 'next_billing'
      ? dateLabel
        ? `This change takes effect on ${dateLabel}, at the next billing date.`
        : 'This change takes effect on the next billing date.'
      : dateLabel
        ? `This change is already in effect from ${dateLabel}.`
        : 'This change is already in effect.';

  const differenceLines = [timingLine, priceLine];
  if (addedFeatures.length === 0 && removedFeatures.length === 0) {
    differenceLines.push(
      `${to.summary} Your included features stay the same.`,
    );
  } else {
    differenceLines.push(to.summary);
  }

  const extraNote = (draft.extraNote || '').trim();
  const greeting = draft.firstName?.trim() ? `Hi ${draft.firstName.trim()},` : 'Hi,';
  const subject = `Your SeaJourney plan is changing from ${from.label} to ${to.label}`;

  const listHtml = (items: string[]) =>
    items
      .map(
        (item) =>
          `<li style="margin:0 0 6px;color:#1e1e1e;font-size:13px;line-height:1.5;">${item}</li>`,
      )
      .join('');

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${subject}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f7fb;padding:24px 0;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #dde4f0;">
          <tr>
            <td bgcolor="${EMAIL_PRIMARY_BLUE}" style="padding:24px 24px 18px;color:#ffffff;text-align:center;">
              <img src="${SITE_URL}/logo-seajourney.png" alt="SeaJourney" width="200" style="display:block;margin:0 auto;max-width:200px;height:auto;border:0;" />
              <p style="margin:12px 0 0;font-size:12px;opacity:0.85;">Plan change notice</p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 24px 6px;color:#1e1e1e;font-size:14px;line-height:1.6;">
              <p style="margin:0 0 10px;">${greeting}</p>
              <p style="margin:0 0 10px;">
                Your SeaJourney plan is changing from <strong>${from.label}</strong> to <strong>${to.label}</strong>.
              </p>
              ${differenceLines
                .map((line) => `<p style="margin:0 0 10px;">${line}</p>`)
                .join('')}
              ${
                extraNote
                  ? `<p style="margin:0 0 10px;">${extraNote.replace(/</g, '&lt;')}</p>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td style="padding:10px 24px;background-color:#f9fafb;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding:8px 0;color:#1e1e1e;font-size:13px;"><strong>Previous plan:</strong></td>
                  <td align="right" style="padding:8px 0;color:#1e1e1e;font-size:13px;">${from.label} · ${gbp(from.monthlyGbp)} / month</td>
                </tr>
                <tr>
                  <td style="padding:8px 0;color:#1e1e1e;font-size:13px;"><strong>New plan:</strong></td>
                  <td align="right" style="padding:8px 0;color:#1e1e1e;font-size:13px;">${to.label} · ${gbp(to.monthlyGbp)} / month</td>
                </tr>
              </table>
            </td>
          </tr>
          ${
            addedFeatures.length
              ? `<tr><td style="padding:16px 24px 4px;"><p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#1e1e1e;">Now included</p><ul style="margin:0;padding-left:18px;">${listHtml(addedFeatures)}</ul></td></tr>`
              : ''
          }
          ${
            removedFeatures.length
              ? `<tr><td style="padding:16px 24px 4px;"><p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#1e1e1e;">No longer included</p><ul style="margin:0;padding-left:18px;">${listHtml(removedFeatures)}</ul></td></tr>`
              : ''
          }
          ${
            keptFeatures.length
              ? `<tr><td style="padding:16px 24px 8px;"><p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#1e1e1e;">Still included</p><ul style="margin:0;padding-left:18px;">${listHtml(keptFeatures)}</ul></td></tr>`
              : ''
          }
          <tr>
            <td align="center" style="padding:16px 24px 10px;">
              <a href="${SITE_URL}/dashboard/subscription" style="display:inline-block;padding:12px 26px;background-color:${EMAIL_PRIMARY_BLUE};color:#ffffff;text-decoration:none;border-radius:999px;font-size:14px;font-weight:600;">View subscription</a>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 24px 18px;color:#6b7280;font-size:11px;line-height:1.5;">
              <p style="margin:0;color:#9ca3af;font-size:10px;">This email was sent by SeaJourney to explain a change to your subscription.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject,
    from,
    to,
    priceLine,
    differenceLines,
    addedFeatures,
    removedFeatures,
    keptFeatures,
    html,
  };
}

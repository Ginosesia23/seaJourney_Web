/**
 * Canonical SeaJourney vessel plan catalog (Standard + Plus).
 * Base fee + per-crew seat fee. All marketing surfaces import from here.
 */

export const VESSEL_STANDARD_TIER = 'vessel_standard' as const;
export const VESSEL_PLUS_TIER = 'vessel_plus' as const;
export const VESSEL_STANDARD_SEAT_TIER = 'vessel_standard_seat' as const;
export const VESSEL_PLUS_SEAT_TIER = 'vessel_plus_seat' as const;

export type VesselSaleTier = typeof VESSEL_STANDARD_TIER | typeof VESSEL_PLUS_TIER;

/** Legacy DB / Stripe keys kept for historical rows and display. */
export const LEGACY_VESSEL_TIERS = [
  'vessel_lite',
  'vessel_basic',
  'vessel_pro',
  'vessel_fleet',
] as const;

export const VESSEL_PLAN_PRICING = {
  vessel_standard: {
    monthlyGbp: 39.99,
    annualGbp: 399,
    seatMonthlyGbp: 2.99,
  },
  vessel_plus: {
    monthlyGbp: 89.99,
    annualGbp: 899,
    seatMonthlyGbp: 4.99,
  },
} as const;

export const VESSEL_TRIAL_DAYS = 30;

export const VESSEL_PLANS_HEADLINE =
  'Sea time, tracked automatically for your whole crew.';

export const VESSEL_MULTI_VESSEL_NOTE =
  'Managing more than one vessel? Each vessel pays its own base fee plus seats — talk to us about fleet pricing.';

export const VESSEL_SEAT_BILLING_NOTE =
  'Signup charges the vessel plan only. Approve current crew on the crew page, or invite new crew, and those seats are added from the next monthly renewal. The vessel account is excluded.';

export type VesselPlanCard = {
  tier: VesselSaleTier;
  name: string;
  catalogKey: VesselSaleTier;
  priceMonthly: string;
  priceAnnual: string;
  priceSuffixMonthly: string;
  priceSuffixAnnual: string;
  /** Seat fee line shown under the base price */
  priceLineMonthly: string;
  priceLineAnnual: string;
  description: string;
  cta: string;
  recommended?: boolean;
  features: string[];
  everythingInStandardPlus?: boolean;
};

function gbp(n: number): string {
  return `£${n.toFixed(2)}`;
}

export function vesselMonthlyTotalGbp(
  tier: VesselSaleTier,
  seatCount: number,
): number {
  const p = VESSEL_PLAN_PRICING[tier];
  return Math.round((p.monthlyGbp + Math.max(0, seatCount) * p.seatMonthlyGbp) * 100) / 100;
}

/** Map current or legacy vessel tier onto a sale tier for seat-total estimates. */
export function saleTierForVesselPricing(
  tier: string | null | undefined,
): VesselSaleTier | null {
  const t = (tier || '').toLowerCase();
  if (t === VESSEL_PLUS_TIER || t === 'vessel_basic' || t === 'vessel_pro' || t === 'vessel_fleet') {
    return VESSEL_PLUS_TIER;
  }
  if (t === VESSEL_STANDARD_TIER || t === 'vessel_lite') {
    return VESSEL_STANDARD_TIER;
  }
  return null;
}

export type VesselMonthlyBreakdown = {
  saleTier: VesselSaleTier;
  seatCount: number;
  baseGbp: number;
  seatUnitGbp: number;
  seatsGbp: number;
  totalGbp: number;
};

export function vesselMonthlyBreakdown(
  tier: string | null | undefined,
  seatCount: number,
): VesselMonthlyBreakdown | null {
  const saleTier = saleTierForVesselPricing(tier);
  if (!saleTier) return null;
  const seats = Math.max(0, seatCount);
  const p = VESSEL_PLAN_PRICING[saleTier];
  const seatsGbp = Math.round(seats * p.seatMonthlyGbp * 100) / 100;
  const totalGbp = Math.round((p.monthlyGbp + seatsGbp) * 100) / 100;
  return {
    saleTier,
    seatCount: seats,
    baseGbp: p.monthlyGbp,
    seatUnitGbp: p.seatMonthlyGbp,
    seatsGbp,
    totalGbp,
  };
}

export const VESSEL_STANDARD_FEATURES: string[] = [
  'All vessel features, limited app for crew',
  'Live AIS tracking and automatic vessel state',
  'Crew management, assignments, and onboard tracker',
  'Watch schedules, passage logbook, and tracks map',
  'Testimonial approvals, documents, and AI form builder',
  'Single vessel admin role',
];

export const VESSEL_PLUS_EXTRA_FEATURES: string[] = [
  'All vessel features including multiple roles',
  'All app features free for every crew member',
  'Captain, officer, engineer, and manager logins',
  'AIS history import included after first payment',
];

export const VESSEL_PLAN_CARDS: VesselPlanCard[] = [
  {
    tier: VESSEL_STANDARD_TIER,
    name: 'SeaJourney Standard',
    catalogKey: VESSEL_STANDARD_TIER,
    priceMonthly: gbp(VESSEL_PLAN_PRICING.vessel_standard.monthlyGbp),
    priceAnnual: gbp(VESSEL_PLAN_PRICING.vessel_standard.annualGbp),
    priceSuffixMonthly: '/ month',
    priceSuffixAnnual: '/ year',
    priceLineMonthly: `+ ${gbp(VESSEL_PLAN_PRICING.vessel_standard.seatMonthlyGbp)} per crew member`,
    priceLineAnnual: `+ ${gbp(VESSEL_PLAN_PRICING.vessel_standard.seatMonthlyGbp)} per crew member / month`,
    description:
      'All vessel features, with the limited app for covered crew.',
    cta: 'Start 30-day free trial',
    features: VESSEL_STANDARD_FEATURES,
  },
  {
    tier: VESSEL_PLUS_TIER,
    name: 'SeaJourney Plus',
    catalogKey: VESSEL_PLUS_TIER,
    priceMonthly: gbp(VESSEL_PLAN_PRICING.vessel_plus.monthlyGbp),
    priceAnnual: gbp(VESSEL_PLAN_PRICING.vessel_plus.annualGbp),
    priceSuffixMonthly: '/ month',
    priceSuffixAnnual: '/ year',
    priceLineMonthly: `+ ${gbp(VESSEL_PLAN_PRICING.vessel_plus.seatMonthlyGbp)} per crew member`,
    priceLineAnnual: `+ ${gbp(VESSEL_PLAN_PRICING.vessel_plus.seatMonthlyGbp)} per crew member / month`,
    description:
      'All vessel features including multiple roles, with all app features free for every crew member.',
    cta: 'Start 30-day free trial',
    recommended: true,
    everythingInStandardPlus: true,
    features: VESSEL_PLUS_EXTRA_FEATURES,
  },
];

export const VESSEL_TRIAL_TERMS: string[] = [
  '30-day free trial — no card required',
  'Trial starts after the vessel claim is verified',
  'One trial per vessel, ever',
  'Live AIS tracking and automatic state tracking during trial',
  'Crew seats are free during the trial; after signup, approve crew on the crew page and seats bill from the next cycle',
  'AIS history import is included on Plus after the first successful payment',
  'Cancel anytime — vessel and crew data are retained if unpaid',
];

/** @deprecated Removed 10-crew inclusion model — kept as empty alias for old imports. */
export const VESSEL_PLUS_TRIAL_INCLUSION_NOTE = VESSEL_SEAT_BILLING_NOTE;

/** Shared checkout / offers plan fields derived from catalog cards. */
export function vesselCheckoutFieldsFromCard(
  card: VesselPlanCard,
  billing: 'monthly' | 'annual' = 'monthly',
) {
  return {
    name: card.name,
    catalogKey: card.catalogKey,
    price: billing === 'annual' ? card.priceAnnual : card.priceMonthly,
    priceSuffix:
      billing === 'annual' ? card.priceSuffixAnnual : card.priceSuffixMonthly,
    priceLine: billing === 'annual' ? card.priceLineAnnual : card.priceLineMonthly,
    description: card.description,
    features: card.features,
    cta: card.cta,
    highlighted: card.recommended,
    everythingInStandardPlus: card.everythingInStandardPlus,
  };
}

export function isCurrentVesselSaleTier(tier: string | null | undefined): boolean {
  const t = (tier || '').toLowerCase();
  return t === VESSEL_STANDARD_TIER || t === VESSEL_PLUS_TIER;
}

export function isVesselPlusTier(tier: string | null | undefined): boolean {
  const t = (tier || '').toLowerCase();
  return (
    t === VESSEL_PLUS_TIER ||
    t === 'vessel_basic' ||
    t === 'vessel_pro' ||
    t === 'vessel_fleet'
  );
}

export function isVesselPlanTier(tier: string | null | undefined): boolean {
  const t = (tier || '').toLowerCase();
  return (
    t === VESSEL_STANDARD_TIER ||
    t === VESSEL_PLUS_TIER ||
    t === 'vessel_lite' ||
    t === 'vessel_basic' ||
    t === 'vessel_pro' ||
    t === 'vessel_fleet'
  );
}

export function seatTierForVesselTier(
  tier: string | null | undefined,
): typeof VESSEL_STANDARD_SEAT_TIER | typeof VESSEL_PLUS_SEAT_TIER | null {
  const t = (tier || '').toLowerCase();
  if (t === VESSEL_PLUS_TIER || t === 'vessel_basic' || t === 'vessel_pro' || t === 'vessel_fleet') {
    return VESSEL_PLUS_SEAT_TIER;
  }
  if (t === VESSEL_STANDARD_TIER || t === 'vessel_lite') {
    return VESSEL_STANDARD_SEAT_TIER;
  }
  return null;
}

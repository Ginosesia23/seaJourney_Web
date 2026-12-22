/**
 * Individual crew plans. Two sale plans only: Free (limited app) and Paid (all app features).
 * DB key for Crew Paid remains `premium`. New checkouts use the £6.99 Stripe price.
 * Legacy `standard` / `professional` stay grandfathered until renewal.
 */

export const CREW_PAID_TIER = 'premium' as const;
export const CREW_PAID_MONTHLY_GBP = 6.99;

export const CREW_FREE_FEATURES: string[] = [
  'Manual sea-time logging and calendar',
  'Up to 3 vessels',
  'Crew records and online testimonial storage',
  'Web dashboard only when covered by a vessel plan',
];

export const CREW_LIMITED_FEATURES: string[] = [
  'Sea-time logging and calendar',
  'Vessel assignment and shared record',
  'Testimonial requests',
  'Basic PDF export',
  'Ticket progress basics',
];

export const CREW_PAID_FEATURES: string[] = [
  'Same app as crew covered by a vessel plan',
  'Web dashboard, unlimited vessels, and career progress',
  'Live AIS tracking and personal AIS history',
  'Passage logbook and tracks map',
  'Bridge watch log',
  'Certificates, proof of service, and sea-time requests',
  'PDF and report exports',
  'Crew records and online testimonials',
];

export const CREW_FREE_PLAN = {
  name: 'Crew Free',
  catalogKey: 'free',
  price: '£0.00',
  priceSuffix: '/ month',
  description: 'Limited app for crew who are not covered by a vessel plan.',
  features: CREW_FREE_FEATURES,
  cta: 'Get started',
} as const;

export const CREW_PAID_PLAN = {
  name: 'Crew Paid',
  catalogKey: CREW_PAID_TIER,
  price: `£${CREW_PAID_MONTHLY_GBP.toFixed(2)}`,
  priceSuffix: '/ month',
  description: 'The full crew app. Covered crew get the same app through their vessel plan.',
  features: CREW_PAID_FEATURES,
  cta: 'Get Started',
  highlighted: true,
} as const;

/** Paid-app crew tiers, including grandfathered removed tiers until renewal. */
export const CREW_PAID_OR_GRANDFATHERED_TIERS = new Set<string>([
  'premium',
  'standard',
  'pro',
  'professional',
]);

export function isCrewPaidOrGrandfatheredTier(tier: string | null | undefined): boolean {
  return CREW_PAID_OR_GRANDFATHERED_TIERS.has((tier || '').toLowerCase().trim());
}

/**
 * Stripe product IDs for crew and vessel subscription catalogs.
 * Live deploys use STRIPE_CREW_SUBSCRIPTION_PRODUCT_ID. Older names remain as
 * fallbacks so existing local env files keep working.
 */

function normalizeStripeProductId(raw: string | undefined): string | null {
  const value = raw?.trim().replace(/[;,\s]+$/, '');
  return value || null;
}

export function getCrewStripeProductId(): string | null {
  return (
    normalizeStripeProductId(process.env.STRIPE_CREW_SUBSCRIPTION_PRODUCT_ID) ||
    normalizeStripeProductId(process.env.STRIPE_CREW_PAID_SUBSCRIPTION_KEY) ||
    normalizeStripeProductId(process.env.STRIPE_SUBSCRIPTION_PRODUCT_ID)
  );
}

export function getVesselStripeProductId(): string | null {
  return normalizeStripeProductId(process.env.STRIPE_VESSEL_SUBSCRIPTION_PRODUCT_ID);
}

export function crewStripeProductIdMissingMessage(): string {
  return 'Stripe crew product ID is not configured. Please set STRIPE_CREW_SUBSCRIPTION_PRODUCT_ID.';
}

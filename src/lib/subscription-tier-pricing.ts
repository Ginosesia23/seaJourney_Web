/**
 * Map Stripe subscription prices → canonical DB tier keys (monthly GBP).
 * Used by admin revenue / dashboard so totals track live Stripe prices.
 */

export const FALLBACK_TIER_PRICING_GBP: Record<string, number> = {
  free: 0,
  crew_limited: 0,
  vessel_linked: 0,
  standard: 4.99,
  premium: 6.99,
  crew_paid: 6.99,
  pro: 14.99,
  professional: 14.99,
  // Current sale tiers
  vessel_standard: 29.99,
  vessel_plus: 79.99,
  // Legacy fallbacks for historical MRR / display only
  vessel_lite: 49.99,
  vessel_basic: 79.99,
  vessel_pro: 99.99,
  vessel_fleet: 249.99,
};

export type StripePriceLike = {
  unit_amount?: number | null;
  nickname?: string | null;
  metadata?: Record<string, string> | null;
  created?: number | null;
  recurring?: {
    interval?: string | null;
    interval_count?: number | null;
  } | null;
};

/** Normalize raw Stripe tier / nickname into users.subscription_tier values. */
export function canonicalizeSubscriptionTier(raw: string | null | undefined): string | null {
  const lower = (raw || '')
    .toLowerCase()
    .replace(/^(sj_|sea_journey_)/i, '')
    .replace(/[\s-]+/g, '_')
    .trim();

  if (!lower || lower === 'unknown') return null;

  if (lower === 'seajourney_standard' || lower === 'vessel_standard') {
    return 'vessel_standard';
  }
  if (lower === 'seajourney_plus' || lower === 'vessel_plus') {
    return 'vessel_plus';
  }

  const isVessel = lower.includes('vessel') || lower.includes('fleet');

  if (isVessel || lower === 'vessel_standard' || lower === 'vessel_plus') {
    if (lower === 'vessel_standard' || lower === 'seajourney_standard') {
      return 'vessel_standard';
    }
    if (lower === 'vessel_plus' || lower === 'seajourney_plus' || lower === 'plus') {
      return 'vessel_plus';
    }
    if (lower.includes('fleet')) return 'vessel_fleet';
    if (lower.includes('pro') && !lower.includes('premium') && !lower.includes('plus')) {
      return 'vessel_pro';
    }
    if (lower.includes('premium') || lower.includes('basic')) return 'vessel_basic';
    if (lower.includes('lite')) return 'vessel_lite';
    if (lower.includes('plus')) return 'vessel_plus';
    if (lower.includes('standard')) return 'vessel_standard';
  }

  if (lower.includes('professional') || lower === 'pro' || lower === 'crew_pro') {
    return 'professional';
  }
  if (
    lower.includes('premium') ||
    lower === 'paid' ||
    lower === 'crew_paid' ||
    lower.includes('crew_paid')
  ) {
    return 'premium';
  }
  if (lower.includes('standard')) return 'standard';

  if (
    lower === 'vessel_standard' ||
    lower === 'vessel_plus' ||
    lower === 'vessel_lite' ||
    lower === 'vessel_basic' ||
    lower === 'vessel_pro' ||
    lower === 'vessel_fleet' ||
    lower === 'standard' ||
    lower === 'premium' ||
    lower === 'professional' ||
    lower === 'pro'
  ) {
    return lower === 'pro' ? 'professional' : lower;
  }

  return lower;
}

/** Convert a Stripe recurring price to monthly GBP major units. */
export function stripePriceToMonthlyGbp(price: StripePriceLike): number | null {
  if (price.unit_amount == null || !Number.isFinite(price.unit_amount)) return null;

  const amount = price.unit_amount / 100;
  const interval = price.recurring?.interval || 'month';
  const intervalCount = Math.max(1, price.recurring?.interval_count ?? 1);

  if (interval === 'year') return amount / (12 * intervalCount);
  if (interval === 'month') return amount / intervalCount;
  if (interval === 'week') return (amount * 52) / (12 * intervalCount);
  if (interval === 'day') return (amount * 365) / (12 * intervalCount);

  // One-time / unknown — treat as monthly for admin MRR display
  return amount;
}

export function buildTierPricingMapFromStripePrices(
  prices: StripePriceLike[],
  fallback: Record<string, number> = FALLBACK_TIER_PRICING_GBP,
): Record<string, number> {
  const fromStripe: Record<string, { amount: number; interval: string }> = {};

  for (const price of prices) {
    if (isSeatAddonPrice(price)) continue;
    const rawTier =
      price.metadata?.tier || price.metadata?.price_tier || price.nickname || '';
    const tier = canonicalizeSubscriptionTier(rawTier);
    if (!tier) continue;

    const monthly = stripePriceToMonthlyGbp(price);
    if (monthly == null || monthly < 0) continue;

    const interval = price.recurring?.interval || 'month';
    const existing = fromStripe[tier];

    if (!existing) {
      fromStripe[tier] = { amount: monthly, interval };
      continue;
    }

    // Prefer real monthly prices over annualized yearly ones
    if (interval === 'month' && existing.interval !== 'month') {
      fromStripe[tier] = { amount: monthly, interval };
      continue;
    }
    if (existing.interval === 'month' && interval !== 'month') {
      continue;
    }
    if (monthly < existing.amount) {
      fromStripe[tier] = { amount: monthly, interval };
    }
  }

  const mapped: Record<string, number> = {};
  for (const [tier, entry] of Object.entries(fromStripe)) {
    mapped[tier] = entry.amount;
  }

  if (mapped.professional != null) mapped.pro = mapped.professional;
  if (mapped.pro != null && mapped.professional == null) {
    mapped.professional = mapped.pro;
  }

  return { ...fallback, ...mapped };
}

export function lookupTierPriceGbp(
  tierPricing: Record<string, number>,
  tier: string | null | undefined,
): number {
  const key = (tier || 'free').toLowerCase().trim();
  if (key in tierPricing) return tierPricing[key] ?? 0;
  const canonical = canonicalizeSubscriptionTier(key);
  if (canonical && canonical in tierPricing) return tierPricing[canonical] ?? 0;
  return 0;
}

export function formatGbpAmount(amount: number): string {
  if (!Number.isFinite(amount)) return 'Price unavailable';
  return `£${amount.toFixed(2)}`;
}

function stripePriceRawTier(price: StripePriceLike): string {
  return String(
    price.metadata?.tier || price.metadata?.price_tier || price.nickname || '',
  );
}

function normalizeStripeTierKey(raw: string): string {
  return raw.toLowerCase().replace(/[\s-]+/g, '_').trim();
}

export function isSeatAddonPrice(price: StripePriceLike): boolean {
  const raw = normalizeStripeTierKey(stripePriceRawTier(price));
  return raw.endsWith('_seat') || raw.includes('_seat');
}

/** Marketing / fallback monthly price for a plan name or tier key. */
export function catalogMonthlyPriceLabel(planNameOrTier: string): string {
  const tier = canonicalizeSubscriptionTier(planNameOrTier) ?? planNameOrTier;
  return formatGbpAmount(lookupTierPriceGbp(FALLBACK_TIER_PRICING_GBP, tier));
}

export function findMatchingStripePrice<T extends StripePriceLike & { id?: string }>(
  prices: readonly T[],
  planNameOrTier: string,
  options?: { interval?: 'month' | 'year' },
): T | undefined {
  const templateTier = canonicalizeSubscriptionTier(planNameOrTier);
  if (!templateTier) return undefined;
  const isVesselTemplate = templateTier.startsWith('vessel_');
  const preferredInterval = options?.interval ?? 'month';

  const matches = prices.filter((price) => {
    if (isSeatAddonPrice(price)) return false;
    const raw = stripePriceRawTier(price);
    const priceTier = canonicalizeSubscriptionTier(raw);
    if (!priceTier) return false;
    const isVesselPrice =
      priceTier.startsWith('vessel_') || raw.toLowerCase().includes('vessel');
    if (isVesselPrice !== isVesselTemplate) return false;
    if (priceTier === templateTier) return true;
    if (templateTier === 'professional' && (priceTier === 'pro' || priceTier === 'professional')) {
      return true;
    }
    if (templateTier === 'pro' && (priceTier === 'pro' || priceTier === 'professional')) {
      return true;
    }
    return false;
  });

  if (matches.length === 0) return undefined;
  const preferred = matches.filter(
    (p) => (p.recurring?.interval || 'month') === preferredInterval,
  );
  const newestFirst = (list: readonly T[]) =>
    [...list].sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  if (preferred.length > 0) return newestFirst(preferred)[0];
  const monthly = newestFirst(
    matches.filter((p) => (p.recurring?.interval || 'month') === 'month'),
  )[0];
  return monthly ?? newestFirst(matches)[0];
}

function seatTierForSaleTier(tier: string | null | undefined): string | null {
  const canonical = canonicalizeSubscriptionTier(tier) ?? (tier || '').toLowerCase();
  if (
    canonical === 'vessel_plus' ||
    canonical === 'vessel_basic' ||
    canonical === 'vessel_pro' ||
    canonical === 'vessel_fleet'
  ) {
    return 'vessel_plus_seat';
  }
  if (canonical === 'vessel_standard' || canonical === 'vessel_lite') {
    return 'vessel_standard_seat';
  }
  return null;
}

export function findMatchingStripeSeatPrice<T extends StripePriceLike>(
  prices: readonly T[],
  planNameOrTier: string,
): T | undefined {
  const seatTier = seatTierForSaleTier(planNameOrTier);
  if (!seatTier) return undefined;
  return prices.find((price) => {
    const raw = normalizeStripeTierKey(stripePriceRawTier(price));
    return raw === seatTier;
  });
}

export function stripeSeatPriceLine(
  unitAmount: number,
  options?: { interval?: 'month' | 'year' },
): string {
  const label = formatGbpAmount(unitAmount / 100);
  return options?.interval === 'year'
    ? `+ ${label} per crew member / month`
    : `+ ${label} per crew member`;
}

export function overlayCatalogAndStripePrice<T extends {
  name: string;
  price: string;
  priceSuffix?: string;
  priceId?: string;
  catalogKey?: string;
  priceLine?: string;
}>(template: T, prices: readonly StripePriceLike[] | null | undefined, options?: { interval?: 'month' | 'year' }): T {
  const tierLookup = template.catalogKey ?? template.name;
  const preferredInterval = options?.interval ?? 'month';
  const catalog = catalogMonthlyPriceLabel(tierLookup);
  const priceList = prices?.length
    ? (prices as Array<StripePriceLike & { id?: string }>)
    : [];
  const match = priceList.length
    ? findMatchingStripePrice(priceList, tierLookup, options)
    : undefined;
  const displayPrice =
    preferredInterval === 'year' && template.price ? template.price : catalog;
  const displaySuffix =
    preferredInterval === 'year' && template.priceSuffix
      ? template.priceSuffix
      : template.priceSuffix ?? '/ month';

  let next: T = {
    ...template,
    price: displayPrice,
    priceSuffix: displaySuffix,
  };

  const matchInterval = match?.recurring?.interval || 'month';
  const intervalMatches =
    !!match &&
    match.unit_amount != null &&
    matchInterval === preferredInterval;

  if (intervalMatches && match) {
    next = {
      ...next,
      price: formatGbpAmount(match.unit_amount! / 100),
      priceSuffix: matchInterval === 'year' ? '/ year' : '/ month',
      priceId: match.id,
    };
  }

  if (template.priceLine) {
    const seat = findMatchingStripeSeatPrice(priceList, tierLookup);
    if (seat?.unit_amount != null) {
      next = {
        ...next,
        priceLine: stripeSeatPriceLine(seat.unit_amount, {
          interval: preferredInterval,
        }),
      };
    }
  }

  return next;
}

/**
 * Self-test: catalog prices and Stripe plan matching.
 * Run: npx tsx src/lib/subscription-tier-pricing.selftest.ts
 */

import {
  catalogMonthlyPriceLabel,
  canonicalizeSubscriptionTier,
  findMatchingStripePrice,
  findMatchingStripeSeatPrice,
  overlayCatalogAndStripePrice,
} from './subscription-tier-pricing';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

assert(catalogMonthlyPriceLabel('Crew Paid') === '£6.99', 'crew paid catalog');
assert(catalogMonthlyPriceLabel('premium') === '£6.99', 'crew paid db key');
assert(catalogMonthlyPriceLabel('SeaJourney Standard') === '£29.99', 'vessel standard catalog');
assert(catalogMonthlyPriceLabel('SeaJourney Plus') === '£79.99', 'vessel plus catalog');

assert(canonicalizeSubscriptionTier('Crew Paid') === 'premium', 'crew paid → premium');
assert(canonicalizeSubscriptionTier('SeaJourney Standard') === 'vessel_standard', 'sale standard');
assert(canonicalizeSubscriptionTier('SeaJourney Plus') === 'vessel_plus', 'sale plus');

const prices = [
  { id: 'p_paid', unit_amount: 699, nickname: 'Crew Paid', metadata: { tier: 'premium' }, recurring: { interval: 'month' } },
  { id: 'p_std_old', unit_amount: 3999, nickname: 'SeaJourney Standard', metadata: { tier: 'vessel_standard' }, recurring: { interval: 'month' }, created: 1 },
  { id: 'p_std', unit_amount: 2999, nickname: 'SeaJourney Standard', metadata: { tier: 'vessel_standard' }, recurring: { interval: 'month' }, created: 2 },
  { id: 'p_std_year', unit_amount: 29999, nickname: 'SeaJourney Standard Annual', metadata: { tier: 'vessel_standard' }, recurring: { interval: 'year' } },
  { id: 'p_std_seat', unit_amount: 299, nickname: 'Standard seat', metadata: { tier: 'vessel_standard_seat' }, recurring: { interval: 'month' } },
];

const paid = findMatchingStripePrice(prices, 'Crew Paid');
assert(paid?.id === 'p_paid', 'match Crew Paid');
const std = findMatchingStripePrice(prices, 'SeaJourney Standard');
assert(std?.id === 'p_std', 'match SeaJourney Standard');
assert(
  findMatchingStripePrice(prices, 'SeaJourney Standard')?.id !== 'p_std_seat',
  'seat add-on is not treated as the Standard plan price',
);
assert(
  findMatchingStripeSeatPrice(prices, 'vessel_standard')?.id === 'p_std_seat',
  'match Standard seat price',
);

const shown = overlayCatalogAndStripePrice(
  { name: 'Crew Paid', catalogKey: 'premium', price: '£0.00', priceSuffix: '/ month' },
  prices,
);
assert(shown.price === '£6.99', 'advertised crew paid price comes from Stripe');
assert(shown.priceId === 'p_paid', 'checkout still uses the Stripe price id');

const liveCrew = overlayCatalogAndStripePrice(
  { name: 'Crew Paid', catalogKey: 'premium', price: '£6.99', priceSuffix: '/ month' },
  [{ id: 'p_paid_live', unit_amount: 799, nickname: 'Crew Paid', metadata: { tier: 'premium' }, recurring: { interval: 'month' } }],
);
assert(liveCrew.price === '£7.99', 'crew paid display follows the live Stripe amount');

const vesselMonthly = overlayCatalogAndStripePrice(
  {
    name: 'SeaJourney Standard',
    catalogKey: 'vessel_standard',
    price: '£0.00',
    priceSuffix: '/ month',
    priceLine: '+ £0.00 per crew member',
  },
  prices,
);
assert(vesselMonthly.price === '£29.99', 'vessel monthly display comes from Stripe');
assert(
  findMatchingStripePrice(prices, 'SeaJourney Standard')?.id === 'p_std',
  'newer Standard monthly Stripe price wins over an older leftover',
);
assert(vesselMonthly.priceId === 'p_std', 'vessel monthly checkout uses Stripe price id');
assert(
  vesselMonthly.priceLine === '+ £2.99 per crew member',
  'vessel seat line comes from Stripe',
);

const vesselAnnual = overlayCatalogAndStripePrice(
  {
    name: 'SeaJourney Standard',
    catalogKey: 'vessel_standard',
    price: '£299.99',
    priceSuffix: '/ year',
    priceLine: '+ £2.99 per crew member / month',
  },
  prices,
  { interval: 'year' },
);
assert(vesselAnnual.price === '£299.99', 'vessel annual display comes from Stripe');
assert(vesselAnnual.priceId === 'p_std_year', 'vessel annual checkout uses Stripe yearly price id');
assert(
  vesselAnnual.priceLine === '+ £2.99 per crew member / month',
  'annual vessel cards still show the monthly Stripe seat fee',
);

const fallback = overlayCatalogAndStripePrice(
  { name: 'Crew Paid', catalogKey: 'premium', price: '£6.99', priceSuffix: '/ month' },
  [],
);
assert(fallback.price === '£6.99', 'catalog remains the fallback when Stripe prices are missing');
assert(fallback.priceId == null, 'fallback plans have no Stripe price id');

const vesselFallback = overlayCatalogAndStripePrice(
  {
    name: 'SeaJourney Standard',
    catalogKey: 'vessel_standard',
    price: '£29.99',
    priceSuffix: '/ month',
    priceLine: '+ £2.99 per crew member',
  },
  [],
);
assert(vesselFallback.price === '£29.99', 'vessel catalog remains the fallback when Stripe prices are missing');
const plusFallback = overlayCatalogAndStripePrice(
  {
    name: 'SeaJourney Plus',
    catalogKey: 'vessel_plus',
    price: '£79.99',
    priceSuffix: '/ month',
    priceLine: '+ £4.99 per crew member',
  },
  null,
);
assert(plusFallback.price === '£79.99', 'plus catalog remains the fallback when Stripe prices are missing');

console.log('subscription-tier-pricing.selftest: all scenarios passed');

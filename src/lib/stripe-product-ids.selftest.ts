import assert from 'node:assert/strict';

import { getCrewStripeProductId } from './stripe-product-ids';

const keys = [
  'STRIPE_CREW_SUBSCRIPTION_PRODUCT_ID',
  'STRIPE_CREW_PAID_SUBSCRIPTION_KEY',
  'STRIPE_SUBSCRIPTION_PRODUCT_ID',
] as const;

const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

function restore() {
  for (const key of keys) {
    if (previous[key] == null) delete process.env[key];
    else process.env[key] = previous[key];
  }
}

try {
  for (const key of keys) delete process.env[key];
  assert.equal(getCrewStripeProductId(), null);

  process.env.STRIPE_SUBSCRIPTION_PRODUCT_ID = 'prod_legacy';
  assert.equal(getCrewStripeProductId(), 'prod_legacy');

  process.env.STRIPE_CREW_PAID_SUBSCRIPTION_KEY = 'prod_paid_key;';
  assert.equal(getCrewStripeProductId(), 'prod_paid_key');

  process.env.STRIPE_CREW_SUBSCRIPTION_PRODUCT_ID = ' prod_crew ';
  assert.equal(getCrewStripeProductId(), 'prod_crew');
} finally {
  restore();
}

console.log('stripe-product-ids.selftest: ok');

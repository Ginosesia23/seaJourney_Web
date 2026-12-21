import assert from 'node:assert/strict';

import { premiumToPlusSkipReason } from './premium-to-plus-migration';

assert.equal(
  premiumToPlusSkipReason({ status: 'active', cancelAtPeriodEnd: false, pendingTier: null }),
  null,
);
assert.equal(
  premiumToPlusSkipReason({ status: 'canceled', cancelAtPeriodEnd: false, pendingTier: null }),
  'status_canceled',
);
assert.equal(
  premiumToPlusSkipReason({ status: 'active', cancelAtPeriodEnd: true, pendingTier: null }),
  'cancels_at_period_end',
);
assert.equal(
  premiumToPlusSkipReason({
    status: 'active',
    cancelAtPeriodEnd: false,
    pendingTier: 'vessel_plus',
  }),
  'already_scheduled',
);

console.log('premium-to-plus-migration.selftest: ok');

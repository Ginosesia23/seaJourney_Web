import assert from 'node:assert/strict';

import {
  buildPlanChangeNotice,
  noticeKeyForCurrentTier,
} from './plan-change-notice';

assert.equal(noticeKeyForCurrentTier('premium', 'crew'), 'crew_paid');
assert.equal(noticeKeyForCurrentTier('vessel_basic', 'vessel'), 'vessel_basic');

const paid = buildPlanChangeNotice({
  fromKey: 'crew_premium_legacy',
  toKey: 'crew_paid',
  timing: 'already_applied',
  firstName: 'Alex',
});

assert.match(paid.subject, /Crew Premium \(legacy\).*Crew Paid/);
assert.match(paid.priceLine, /£9\.99/);
assert.match(paid.priceLine, /£6\.99/);
assert.match(paid.priceLine, /saving of £3\.00/);
assert.equal(paid.addedFeatures.length, 0);
assert.equal(paid.removedFeatures.length, 0);
assert.match(paid.html, /included features stay the same/);

const plus = buildPlanChangeNotice({
  fromKey: 'vessel_basic',
  toKey: 'vessel_plus',
  timing: 'next_billing',
  effectiveDate: '2027-01-06',
});
assert.match(plus.differenceLines[0], /6 January 2027/);
assert.match(plus.html, /SeaJourney Plus/);

console.log('plan-change-notice.selftest: ok');

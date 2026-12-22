/**
 * Stay-scoped vessel approval checks.
 * Run: npx tsx src/lib/vessel-stay-approval.selftest.ts
 */

import { coverageApprovalCoversStay } from './vessel-stay-approval';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const firstStay = '2026-01-10T09:00:00.000Z';
const approvedDuringFirstStay = '2026-01-11T12:00:00.000Z';
const secondStay = '2026-06-01T08:00:00.000Z';

assert(
  coverageApprovalCoversStay({
    status: 'approved',
    reviewedAt: approvedDuringFirstStay,
    stayCreatedAt: firstStay,
  }),
  'Approval given during the current stay covers that stay',
);

assert(
  !coverageApprovalCoversStay({
    status: 'approved',
    reviewedAt: approvedDuringFirstStay,
    stayCreatedAt: secondStay,
  }),
  'Last stay approval does not cover a later rejoin',
);

assert(
  !coverageApprovalCoversStay({
    status: 'pending',
    reviewedAt: approvedDuringFirstStay,
    stayCreatedAt: firstStay,
  }),
  'Pending coverage does not grant the stay',
);

assert(
  !coverageApprovalCoversStay({
    status: 'approved',
    reviewedAt: approvedDuringFirstStay,
  }),
  'Approval without a current stay does not grant coverage',
);

assert(
  coverageApprovalCoversStay({
    status: 'approved',
    updatedAt: approvedDuringFirstStay,
    stayCreatedAt: firstStay,
  }),
  'Legacy approvals without reviewed_at still cover the stay they were updated for',
);

console.log('vessel-stay-approval.selftest ok');

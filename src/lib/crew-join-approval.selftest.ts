/**
 * Run: npx tsx src/lib/crew-join-approval.selftest.ts
 */

import {
  vesselCanOpenCrewProfile,
  vesselHasCrewDataAccess,
} from './crew-join-approval';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

assert(
  !vesselCanOpenCrewProfile({ assignmentActive: true, joinApproved: false }),
  'Unapproved active join cannot open the crew profile',
);
assert(
  vesselCanOpenCrewProfile({ assignmentActive: true, joinApproved: true }),
  'Approved active crew profile can be opened',
);
assert(
  vesselCanOpenCrewProfile({ assignmentActive: false, joinApproved: false }),
  'Past members keep record access after they leave',
);
assert(
  vesselHasCrewDataAccess({
    assignmentActive: true,
    joinApproved: true,
    accessRequestApproved: false,
  }),
  'Approved current stay unlocks vessel data without a separate request',
);
assert(
  !vesselHasCrewDataAccess({
    assignmentActive: true,
    joinApproved: false,
    accessRequestApproved: true,
  }),
  'Unapproved current stay stays closed even if an older access row exists',
);
assert(
  vesselHasCrewDataAccess({
    assignmentActive: false,
    joinApproved: false,
    accessRequestApproved: true,
  }),
  'Past members keep previously granted vessel data access',
);

console.log('crew-join-approval.selftest ok');

/**
 * Self-test: vessel plan coverage auto-access marker.
 * Run: npx tsx src/lib/vessel-crew-access.selftest.ts
 */

import {
  isAutoGrantedVesselAccessNote,
  isJoinGrantedVesselAccessNote,
  isVesselManagedAccessNote,
  VESSEL_JOIN_ACCESS_MARKER,
  VESSEL_PLAN_ACCESS_MARKER,
} from './vessel-crew-access';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

assert(
  isAutoGrantedVesselAccessNote(
    `${VESSEL_PLAN_ACCESS_MARKER} Auto-approved while covered by this vessel subscription`,
  ),
  'auto-grant notes are recognised',
);
assert(
  !isAutoGrantedVesselAccessNote('Crew approved from Inbox'),
  'manual approvals are left alone',
);
assert(!isAutoGrantedVesselAccessNote(null), 'empty notes are not auto-grants');
assert(
  isJoinGrantedVesselAccessNote(
    `${VESSEL_JOIN_ACCESS_MARKER} Auto-approved when the vessel approved this crew stay`,
  ),
  'join-approval notes are recognised',
);
assert(
  !isAutoGrantedVesselAccessNote(
    `${VESSEL_JOIN_ACCESS_MARKER} Auto-approved when the vessel approved this crew stay`,
  ),
  'join-approval grants are not treated as plan-coverage grants',
);
assert(
  isVesselManagedAccessNote(`${VESSEL_PLAN_ACCESS_MARKER} covered`),
  'coverage grants stay vessel-managed',
);
assert(
  !isVesselManagedAccessNote('Crew approved from Inbox'),
  'manual approvals stay crew-managed',
);

console.log('vessel-crew-access.selftest ok');

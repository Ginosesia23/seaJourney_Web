/**
 * Access-model entitlement checks (no network).
 * Run: npx tsx src/lib/access-model.selftest.ts
 */

import {
  crewVesselLimit,
  hasCrewAisLiveTrackingTier,
  hasCrewPremiumPlusFeatures,
  hasCrewRecordsAccess,
  hasDashboardAccess,
  hasVesselPlanFeatures,
  hasVesselPremiumPlusFeatures,
  hasPassagesMapAccess,
  hasAisHistoryImportTier,
} from '../supabase/database/subscription-helpers';
import { CREW_FREE_ALLOWED_HREFS } from './vessel-linked-features';
import { isCrewRestrictedDashboardHrefAllowed } from './feature-flags/crew-restricted-nav';
import {
  getEffectiveCrewFeatureTier,
  isCrewLimitedNavigationRestricted,
} from './crew-vessel-feature-boost';
import { vesselMonthlyBreakdown } from './vessel-plans';
import { shouldIncludePlusPremiumOnNewAssignment } from './vessel-seats';
import { VESSEL_PLANS_THAT_PAUSE_CREW_BILLING } from './vessel-crew-plan-constants';
import { assignmentGrantsPlusCrewFeatures } from './crew-vessel-feature-boost';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const active = {
  subscription_status: 'active',
  stripe_subscription_id: 'sub_test',
};

assert(
  !hasCrewPremiumPlusFeatures({ ...active, role: 'crew', subscription_tier: 'free' }),
  'Crew Free cannot use paid app features',
);
assert(
  !hasDashboardAccess({ role: 'crew', subscription_tier: 'free', subscription_status: 'inactive' }),
  'Crew Free cannot open the web dashboard',
);
assert(
  hasDashboardAccess(
    { role: 'crew', subscription_tier: 'free', subscription_status: 'inactive' },
    { managerTier: 'vessel_plus' },
  ),
  'Crew Free covered by Vessel Plus can open the web dashboard',
);
assert(
  hasDashboardAccess(
    { role: 'crew', subscription_tier: 'free', subscription_status: 'inactive' },
    { managerTier: 'vessel_standard' },
  ),
  'Crew Free covered by Vessel Standard can open the web dashboard',
);
assert(
  hasDashboardAccess(
    { role: 'crew', subscription_tier: 'free', subscription_status: 'inactive' },
    { assignedVesselId: 'vessel-1' },
  ),
  'Crew Free with an active vessel assignment can open the web dashboard',
);
assert(
  hasDashboardAccess({
    role: 'crew',
    subscription_tier: 'premium',
    subscription_status: 'active',
    stripe_subscription_id: 'sub_test',
  }),
  'Crew Paid can open the web dashboard',
);
assert(
  hasDashboardAccess({
    role: 'crew',
    subscription_tier: 'crew_limited',
    subscription_status: 'active',
  }),
  'Vessel-managed crew can open the web dashboard',
);
assert(
  hasCrewRecordsAccess({ role: 'crew', subscription_tier: 'free', subscription_status: 'inactive' }),
  'Crew Free can store crew records and testimonials online',
);
assert(
  !hasCrewAisLiveTrackingTier({ role: 'crew', subscription_tier: 'free', subscription_status: 'inactive' }),
  'Crew Free cannot use live AIS',
);
assert(
  !hasAisHistoryImportTier({ role: 'crew', subscription_tier: 'free', subscription_status: 'inactive' }),
  'Crew Free cannot import AIS history',
);
assert(
  crewVesselLimit({ role: 'crew', subscription_tier: 'free' }) === 3,
  'Crew Free is limited to 3 vessels',
);
assert(
  crewVesselLimit({ ...active, role: 'crew', subscription_tier: 'premium' }) == null,
  'Crew Paid has no 3-vessel cap',
);
assert(
  CREW_FREE_ALLOWED_HREFS.includes('/dashboard/current') &&
    CREW_FREE_ALLOWED_HREFS.includes('/dashboard/career-documents') &&
    !CREW_FREE_ALLOWED_HREFS.includes('/dashboard/ais-import') &&
    !CREW_FREE_ALLOWED_HREFS.includes('/dashboard/career-progress') &&
    !CREW_FREE_ALLOWED_HREFS.includes('/dashboard/export'),
  'Crew Free nav is manual logging plus crew records',
);
assert(
  isCrewRestrictedDashboardHrefAllowed(
    '/dashboard/current',
    { role: 'crew', subscription_tier: 'free' },
    { boost: null, managerTier: null, assignedVesselId: null },
    { enabledMap: {}, tierAccess: {} as never, isAdmin: false },
  ),
  'Crew Free can open manual logging',
);
assert(
  !isCrewRestrictedDashboardHrefAllowed(
    '/dashboard/ais-import',
    { role: 'crew', subscription_tier: 'free' },
    { boost: null, managerTier: null, assignedVesselId: null },
    { enabledMap: {}, tierAccess: {} as never, isAdmin: false },
  ),
  'Crew Free cannot open AIS history import',
);
assert(
  isCrewLimitedNavigationRestricted(
    { role: 'crew', subscription_tier: 'free' },
    null,
    { assignedVesselId: 'vessel-1', managerTier: 'vessel_standard' },
  ),
  'Standard-covered Crew Free uses vessel-managed navigation',
);
assert(
  !isCrewLimitedNavigationRestricted(
    { role: 'crew', subscription_tier: 'free' },
    'premium',
    { assignedVesselId: 'vessel-1', managerTier: 'vessel_plus' },
  ),
  'Plus-covered Crew Free gets the paid app navigation',
);
assert(
  !isCrewLimitedNavigationRestricted(
    { role: 'crew', subscription_tier: 'free' },
    'premium',
    { assignedVesselId: 'vessel-1', managerTier: 'vessel_standard' },
  ),
  'Approved Standard coverage gets the same paid app navigation',
);
assert(
  getEffectiveCrewFeatureTier(
    { role: 'crew', subscription_tier: 'free' },
    null,
    { assignedVesselId: 'vessel-1', managerTier: 'vessel_standard' },
  ) === 'crew_limited',
  'Standard-covered Crew Free stays limited until the vessel approves the seat',
);
assert(
  hasCrewPremiumPlusFeatures(
    { role: 'crew', subscription_tier: 'free', subscription_status: 'inactive' },
    'premium',
  ),
  'Plus-covered Crew Free can use paid app features',
);
assert(
  !hasCrewPremiumPlusFeatures({ ...active, role: 'crew', subscription_tier: 'crew_limited' }),
  'Unapproved Standard-covered crew_limited cannot use paid app features',
);
assert(
  hasCrewPremiumPlusFeatures({ ...active, role: 'crew', subscription_tier: 'premium' }),
  'Crew Paid can use paid app features',
);
assert(
  hasCrewPremiumPlusFeatures(
    { ...active, role: 'crew', subscription_tier: 'crew_limited' },
    'premium',
  ),
  'Plus-covered crew get paid app features',
);
assert(
  getEffectiveCrewFeatureTier(
    { role: 'crew', subscription_tier: 'crew_limited' },
    'premium',
  ) === 'premium',
  'Approved Standard coverage grants the same paid app as Crew Paid',
);

assert(
  hasVesselPlanFeatures({ ...active, role: 'vessel', subscription_tier: 'vessel_standard' }),
  'Standard vessel has plan features',
);
assert(
  !hasVesselPremiumPlusFeatures({ ...active, role: 'vessel', subscription_tier: 'vessel_standard' }),
  'Standard vessel cannot use multiple roles',
);
assert(
  hasVesselPremiumPlusFeatures({ ...active, role: 'vessel', subscription_tier: 'vessel_plus' }),
  'Plus vessel can use multiple roles',
);
assert(
  hasPassagesMapAccess({ ...active, role: 'vessel', subscription_tier: 'vessel_standard' }),
  'Standard vessel can use tracks map',
);
assert(
  !hasAisHistoryImportTier({ ...active, role: 'vessel', subscription_tier: 'vessel_standard' }),
  'Standard vessel cannot import AIS history',
);
assert(
  hasAisHistoryImportTier({ ...active, role: 'vessel', subscription_tier: 'vessel_plus' }),
  'Plus vessel can import AIS history',
);
assert(
  hasAisHistoryImportTier({ ...active, role: 'crew', subscription_tier: 'premium' }),
  'Crew Paid can import personal AIS history',
);
assert(
  !hasAisHistoryImportTier({ ...active, role: 'crew', subscription_tier: 'crew_limited' }),
  'Unapproved Standard-covered crew cannot import AIS history',
);
assert(
  hasAisHistoryImportTier(
    { ...active, role: 'crew', subscription_tier: 'crew_limited' },
    'premium',
  ),
  'Approved vessel coverage grants the same personal AIS history as Crew Paid',
);

const plus14 = vesselMonthlyBreakdown('vessel_plus', 14);
assert(plus14?.totalGbp === Math.round((79.99 + 14 * 4.99) * 100) / 100, 'Plus 14 crew billed base + 14 seats');
const std10 = vesselMonthlyBreakdown('vessel_standard', 10);
assert(std10?.totalGbp === Math.round((29.99 + 10 * 2.99) * 100) / 100, 'Standard 10 crew billed base + 10 seats');

assert(shouldIncludePlusPremiumOnNewAssignment('vessel_plus'), 'Plus covers every seat');
assert(!shouldIncludePlusPremiumOnNewAssignment('vessel_standard'), 'Standard still waits for seat approval before paid app inclusion');
assert(!VESSEL_PLANS_THAT_PAUSE_CREW_BILLING.has('vessel_standard'), 'Standard does not pause own plans');
assert(VESSEL_PLANS_THAT_PAUSE_CREW_BILLING.has('vessel_plus'), 'Plus pause path exists');
assert(VESSEL_PLANS_THAT_PAUSE_CREW_BILLING.has('vessel_basic'), 'Legacy Vessel Premium pauses like Plus');
assert(
  !assignmentGrantsPlusCrewFeatures({
    managerTier: 'vessel_plus',
    managerActive: true,
  }),
  'Plus assignment alone does not grant paid app features',
);
assert(
  assignmentGrantsPlusCrewFeatures({
    managerTier: 'vessel_plus',
    managerActive: true,
    coverageApproved: true,
  }),
  'Plus coverage approval grants paid app features',
);
assert(
  assignmentGrantsPlusCrewFeatures({
    managerTier: 'vessel_basic',
    managerActive: true,
    seatBillingApproved: true,
  }),
  'Legacy Vessel Premium seat approval grants paid app features',
);
assert(
  assignmentGrantsPlusCrewFeatures({
    managerTier: 'vessel_standard',
    managerActive: true,
    seatBillingApproved: true,
  }),
  'Standard seat approval grants the same paid app features',
);
assert(
  !assignmentGrantsPlusCrewFeatures({
    managerTier: 'vessel_standard',
    managerActive: true,
  }),
  'Standard assignment alone does not grant paid app features',
);

console.log('access-model.selftest: all scenarios passed');

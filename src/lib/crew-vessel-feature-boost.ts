/**
 * While a crew account is on an active assignment, they inherit the same crew
 * app as Crew Paid once the vessel has approved coverage:
 *   Vessel Standard / Plus (and legacy sale tiers) → Crew Paid features
 * Assignment alone does not unlock paid features. When the assignment ends
 * they fall back to their own tier (crew_limited base, or a resumed personal
 * subscription). Uncovered crew stay limited.
 *
 * Client-safe module — no service-role Supabase imports.
 * Server resolvers live in `crew-vessel-feature-boost.server.ts`.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  canonicalizeVesselTier,
  CREW_LIMITED_TIER,
  hasActiveSubscription,
  hasVesselCrewCoverage,
  isCrewFreeAccount,
  isCrewLimitedAccount,
  isPersonalPlanPausedForVessel,
  type CrewVesselCoverageContext,
} from '@/supabase/database/subscription-helpers';
import { CREW_LIMITED_ALLOWED_HREFS } from '@/lib/vessel-linked-features';
import { coverageApprovalCoversStay } from '@/lib/vessel-stay-approval';

/**
 * Feature ceiling granted to vessel-managed crew from the vessel manager's plan.
 * Higher vessel plans unlock that plan and everything below — never above.
 */
export type CrewVesselFeatureBoost = 'standard' | 'premium' | 'professional';

export type CrewVesselFeatureBoostState = {
  boost: CrewVesselFeatureBoost | null;
  vesselId: string | null;
  vesselName: string | null;
  managerTier: string | null;
  assignedVesselId: string | null;
};

type ManagerRow = {
  id: string;
  subscription_tier: string | null;
  subscription_status: string | null;
  cancel_at_period_end: boolean | null;
  current_period_end: string | null;
  stripe_subscription_id: string | null;
};

function getTierLower(userProfile: unknown): string {
  const p = userProfile as Record<string, unknown> | null | undefined;
  return (p?.subscription_tier || p?.subscriptionTier || 'free')
    .toString()
    .toLowerCase()
    .trim();
}

function getRoleLower(userProfile: unknown): string {
  const p = userProfile as Record<string, unknown> | null | undefined;
  return (p?.role || 'crew').toString().toLowerCase();
}

/** Map vessel manager tier → crew feature ceiling (null = no inclusion / own plan). */
export function vesselTierToCrewFeatureBoost(
  managerTier: string | null | undefined,
): CrewVesselFeatureBoost | null {
  const tier = canonicalizeVesselTier(managerTier);
  // Any active vessel sale plan grants the same crew app after approval.
  if (
    tier === 'vessel_plus' ||
    tier === 'vessel_standard' ||
    tier === 'vessel_pro' ||
    tier === 'vessel_fleet' ||
    tier === 'vessel_basic' ||
    tier === 'vessel_lite'
  ) {
    return 'premium';
  }
  return null;
}

function boostRank(boost: CrewVesselFeatureBoost | null): number {
  if (boost === 'professional') return 3;
  if (boost === 'premium') return 2;
  if (boost === 'standard') return 1;
  return 0;
}

function assignmentVesselTierRank(tier: string | null | undefined): number {
  const t = canonicalizeVesselTier(tier);
  if (t === 'vessel_plus' || t === 'vessel_fleet' || t === 'vessel_pro' || t === 'vessel_basic') {
    return 2;
  }
  if (t === 'vessel_standard' || t === 'vessel_lite') return 1;
  return 0;
}

async function managerForVesselClient(
  supabase: SupabaseClient,
  vesselId: string,
): Promise<ManagerRow | null> {
  const { data: managerIdRpc } = await supabase.rpc('get_vessel_manager_id', {
    p_vessel_id: vesselId,
  });

  const managerId = (managerIdRpc as string | null) || null;
  if (managerId) {
    const { data } = await supabase
      .from('users')
      .select(
        'id, subscription_tier, subscription_status, cancel_at_period_end, current_period_end, stripe_subscription_id',
      )
      .eq('id', managerId)
      .maybeSingle();
    if (data) return data as ManagerRow;
  }

  const { data: byActive } = await supabase
    .from('users')
    .select(
      'id, subscription_tier, subscription_status, cancel_at_period_end, current_period_end, stripe_subscription_id',
    )
    .eq('role', 'vessel')
    .eq('active_vessel_id', vesselId)
    .limit(1)
    .maybeSingle();

  return (byActive as ManagerRow | null) ?? null;
}

function managerGrantsCrewFeatureBoost(manager: ManagerRow | null): CrewVesselFeatureBoost | null {
  if (!manager || !hasActiveSubscription(manager)) return null;
  return vesselTierToCrewFeatureBoost(manager.subscription_tier);
}

/** Plus paid-app features require vessel approval, inclusion, seat approval, pause, or grandfather. */
export function assignmentGrantsPlusCrewFeatures(opts: {
  managerTier: string | null | undefined;
  managerActive: boolean;
  grandfatherCrewBoost?: boolean | null;
  plusPremiumIncluded?: boolean | null;
  seatBillingApproved?: boolean | null;
  coverageApproved?: boolean | null;
  pausedForVessel?: boolean | null;
}): boolean {
  if (opts.grandfatherCrewBoost) return true;
  if (!opts.managerActive) return false;
  if (vesselTierToCrewFeatureBoost(opts.managerTier) !== 'premium') return false;
  return Boolean(
    opts.plusPremiumIncluded ||
      opts.seatBillingApproved ||
      opts.coverageApproved ||
      opts.pausedForVessel,
  );
}

/** Client: resolve best vessel feature boost via RLS-safe supabase client. */
export async function fetchCrewVesselFeatureBoost(
  supabase: SupabaseClient,
  userId: string,
): Promise<CrewVesselFeatureBoostState> {
  const { data: assignments, error } = await supabase
    .from('vessel_assignments')
    .select('vessel_id, grandfather_crew_boost, plus_premium_included, seat_billing_approved, created_at')
    .eq('user_id', userId)
    .is('end_date', null);

  if (error || !assignments?.length) {
    return {
      boost: null,
      vesselId: null,
      vesselName: null,
      managerTier: null,
      assignedVesselId: null,
    };
  }

  const [{ data: coverageRows }, { data: crewRow }] = await Promise.all([
    supabase
      .from('vessel_plan_coverage_requests')
      .select('vessel_id, status, reviewed_at, updated_at, created_at')
      .eq('crew_user_id', userId)
      .eq('status', 'approved'),
    supabase
      .from('users')
      .select('personal_plan_paused_for_vessel_id')
      .eq('id', userId)
      .maybeSingle(),
  ]);
  const coverageByVessel = new Map(
    (coverageRows || []).map((row) => [row.vessel_id as string, row]),
  );
  const pausedVesselId =
    (crewRow?.personal_plan_paused_for_vessel_id as string | null) ?? null;

  let best: CrewVesselFeatureBoost | null = null;
  let bestVesselId: string | null = null;
  let bestManagerTier: string | null = null;
  let bestAssignmentTierRank = -1;
  let assignedVesselId: string | null = null;

  for (const assignment of assignments) {
    const vesselId = assignment.vessel_id as string;
    const manager = await managerForVesselClient(supabase, vesselId);
    if (manager?.id === userId) continue;
    if (!assignedVesselId) assignedVesselId = vesselId;

    const assignmentRank = assignmentVesselTierRank(manager?.subscription_tier);
    if (assignmentRank > bestAssignmentTierRank) {
      bestAssignmentTierRank = assignmentRank;
      bestManagerTier = manager?.subscription_tier ?? null;
    }

    const coverage = coverageByVessel.get(vesselId);
    const plusApproved = assignmentGrantsPlusCrewFeatures({
      managerTier: manager?.subscription_tier,
      managerActive: !!manager && hasActiveSubscription(manager),
      grandfatherCrewBoost: Boolean(assignment.grandfather_crew_boost),
      plusPremiumIncluded: Boolean(assignment.plus_premium_included),
      seatBillingApproved: Boolean(assignment.seat_billing_approved),
      coverageApproved: coverageApprovalCoversStay({
        status: coverage?.status,
        reviewedAt: coverage?.reviewed_at,
        updatedAt: coverage?.updated_at,
        createdAt: coverage?.created_at,
        stayCreatedAt: assignment.created_at,
      }),
      pausedForVessel: pausedVesselId === vesselId,
    });
    const managerBoost = managerGrantsCrewFeatureBoost(manager);
    const boost =
      managerBoost === 'premium' || assignment.grandfather_crew_boost
        ? plusApproved
          ? 'premium'
          : null
        : managerBoost;
    if (boostRank(boost) > boostRank(best)) {
      best = boost;
      bestVesselId = vesselId;
    }
  }

  let vesselName: string | null = null;
  if (bestVesselId) {
    const { data } = await supabase
      .from('vessels_public_identity')
      .select('name')
      .eq('id', bestVesselId)
      .maybeSingle();
    vesselName = (data?.name as string | undefined) ?? null;
  }

  return {
    boost: best,
    vesselId: bestVesselId,
    vesselName,
    managerTier: bestManagerTier,
    assignedVesselId,
  };
}

/**
 * Tier used for crew/captain feature gates (nav, premium tools, APIs).
 * Own subscription applies when not crew_limited and not vessel-paused.
 */
export function getEffectiveCrewFeatureTier(
  userProfile: unknown,
  vesselBoost: CrewVesselFeatureBoost | null,
  vesselContext?: CrewVesselCoverageContext | null,
): string {
  const tier = getTierLower(userProfile);
  const role = getRoleLower(userProfile);
  if (role !== 'crew' && role !== 'captain') return tier;

  const onVesselManagedAccess =
    isCrewLimitedAccount(userProfile) ||
    isPersonalPlanPausedForVessel(userProfile) ||
    (isCrewFreeAccount(userProfile) && hasVesselCrewCoverage(vesselContext));

  // Vessel coverage grants the full app even when the crew member keeps their own plan.
  if (vesselBoost === 'professional' || vesselBoost === 'premium') {
    return 'premium';
  }

  if (!onVesselManagedAccess) {
    return tier;
  }

  return CREW_LIMITED_TIER;
}

/** True when the crew_limited URL allowlist still applies. */
export function isCrewLimitedNavigationRestricted(
  userProfile: unknown,
  vesselBoost: CrewVesselFeatureBoost | null,
  vesselContext?: CrewVesselCoverageContext | null,
): boolean {
  if (vesselBoost) return false;
  if (isCrewLimitedAccount(userProfile)) return true;
  if (isPersonalPlanPausedForVessel(userProfile)) return true;
  if (isCrewFreeAccount(userProfile) && hasVesselCrewCoverage(vesselContext)) {
    return true;
  }
  return false;
}

function hrefMatchesPath(pathname: string, href: string): boolean {
  if (href === '/dashboard') return pathname === '/dashboard';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Dashboard route guard for crew_limited / paused crew. */
export function isCrewDashboardHrefAllowed(
  pathname: string,
  userProfile: unknown,
  vesselBoost: CrewVesselFeatureBoost | null,
): boolean {
  if (!isCrewLimitedNavigationRestricted(userProfile, vesselBoost)) return true;
  return CREW_LIMITED_ALLOWED_HREFS.some((href) => hrefMatchesPath(pathname, href));
}

/** Human-readable label for subscription UI. */
export function crewVesselBoostLabel(boost: CrewVesselFeatureBoost | null): string | null {
  if (boost === 'professional' || boost === 'premium' || boost === 'standard') {
    return 'Covered by vessel plan';
  }
  return null;
}

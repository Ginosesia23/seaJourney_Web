/**
 * Server-only vessel feature boost resolvers (service-role Supabase).
 */

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  canonicalizeVesselTier,
  hasActiveSubscription,
} from '@/supabase/database/subscription-helpers';
import {
  assignmentGrantsPlusCrewFeatures,
  vesselTierToCrewFeatureBoost,
  type CrewVesselFeatureBoost,
  type CrewVesselFeatureBoostState,
} from '@/lib/crew-vessel-feature-boost';
import { coverageApprovalCoversStay } from '@/lib/vessel-stay-approval';

type ManagerRow = {
  id: string;
  subscription_tier: string | null;
  subscription_status: string | null;
  cancel_at_period_end: boolean | null;
  current_period_end: string | null;
  stripe_subscription_id: string | null;
};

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

export async function managerForVessel(vesselId: string): Promise<ManagerRow | null> {
  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('vessel_manager_id')
    .eq('id', vesselId)
    .maybeSingle();

  const managerId = (vessel?.vessel_manager_id as string | null) || null;
  if (managerId) {
    const { data } = await supabaseAdmin
      .from('users')
      .select(
        'id, subscription_tier, subscription_status, cancel_at_period_end, current_period_end, stripe_subscription_id',
      )
      .eq('id', managerId)
      .maybeSingle();
    if (data) return data as ManagerRow;
  }

  const { data: byActive } = await supabaseAdmin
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

async function bestBoostFromAssignments(
  assignments: Array<{
    vessel_id: string;
    grandfather_crew_boost?: boolean | null;
    plus_premium_included?: boolean | null;
    seat_billing_approved?: boolean | null;
    created_at?: string | null;
  }>,
  crewUserId: string,
): Promise<CrewVesselFeatureBoostState> {
  let best: CrewVesselFeatureBoost | null = null;
  let bestVesselId: string | null = null;
  let bestManagerTier: string | null = null;
  let bestAssignmentTierRank = -1;
  let assignedVesselId: string | null = null;

  const vesselIds = assignments.map((assignment) => assignment.vessel_id);
  const [{ data: coverageRows }, { data: crewRow }] = await Promise.all([
    supabaseAdmin
      .from('vessel_plan_coverage_requests')
      .select('vessel_id, status, reviewed_at, updated_at, created_at')
      .eq('crew_user_id', crewUserId)
      .eq('status', 'approved')
      .in('vessel_id', vesselIds),
    supabaseAdmin
      .from('users')
      .select('personal_plan_paused_for_vessel_id')
      .eq('id', crewUserId)
      .maybeSingle(),
  ]);
  const coverageByVessel = new Map(
    (coverageRows || []).map((row) => [row.vessel_id as string, row]),
  );
  const pausedVesselId =
    (crewRow?.personal_plan_paused_for_vessel_id as string | null) ?? null;

  for (const assignment of assignments) {
    const vesselId = assignment.vessel_id;
    const manager = await managerForVessel(vesselId);
    if (manager?.id === crewUserId) continue;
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
    const { data } = await supabaseAdmin
      .from('vessels')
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

/** Server: resolve best vessel feature boost for a crew user (active assignments). */
export async function resolveCrewVesselFeatureBoostForUser(
  userId: string,
): Promise<CrewVesselFeatureBoostState> {
  const { data: assignments, error } = await supabaseAdmin
    .from('vessel_assignments')
    .select('vessel_id, plus_premium_included, grandfather_crew_boost, seat_billing_approved, created_at')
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

  return bestBoostFromAssignments(
    assignments.map((a) => ({
      vessel_id: a.vessel_id as string,
      grandfather_crew_boost: Boolean(a.grandfather_crew_boost),
      plus_premium_included: Boolean(a.plus_premium_included),
      seat_billing_approved: Boolean(a.seat_billing_approved),
      created_at: (a.created_at as string | null) ?? null,
    })),
    userId,
  );
}

/** Server-side: feature boost only (for subscription gates). */
export async function getCrewVesselFeatureBoost(
  userId: string,
): Promise<CrewVesselFeatureBoost | null> {
  return (await resolveCrewVesselFeatureBoostForUser(userId)).boost;
}

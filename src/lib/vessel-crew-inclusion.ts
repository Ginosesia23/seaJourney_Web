/**
 * Vessel Plus / Standard crew coverage helpers.
 *
 * Seat model: every actively assigned, non-grandfathered crew member is a
 * billable seat. Plus includes Crew Premium for covered seats. Standard
 * seats do not include Premium (crew keep their own plans).
 *
 * Coverage pause of a crew member's own subscription happens only via the
 * existing coverage-approval path — never auto-pause.
 */

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { canonicalizeVesselTier } from '@/supabase/database/subscription-helpers';
import { isVesselPlusTier } from '@/lib/vessel-plans';
import { shouldIncludePlusPremiumOnNewAssignment } from '@/lib/vessel-seats';
import { coverageApprovalCoversStay } from '@/lib/vessel-stay-approval';

export async function getVesselManagerSubscriptionTier(
  vesselId: string,
): Promise<string | null> {
  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('vessel_manager_id')
    .eq('id', vesselId)
    .maybeSingle();

  const managerId = vessel?.vessel_manager_id as string | undefined;
  if (!managerId) return null;

  const { data: manager } = await supabaseAdmin
    .from('users')
    .select('subscription_tier, role')
    .eq('id', managerId)
    .maybeSingle();

  if (!manager || manager.role !== 'vesselManager') return null;
  return canonicalizeVesselTier(manager.subscription_tier);
}

export async function vesselManagerIsPlus(vesselId: string): Promise<boolean> {
  const tier = await getVesselManagerSubscriptionTier(vesselId);
  return isVesselPlusTier(tier);
}

/**
 * Whether a new open assignment should set plus_premium_included.
 * Under the seat model there is no 10-crew cap — every Plus seat gets Premium.
 */
export async function shouldIncludePlusPremiumForNewAssignment(
  vesselId: string,
): Promise<boolean> {
  const tier = await getVesselManagerSubscriptionTier(vesselId);
  return shouldIncludePlusPremiumOnNewAssignment(tier);
}

/**
 * Compatibility helper for invite routes (cap removed).
 * Always includes Premium on Plus; never on Standard.
 */
export async function canGrantPremiumInclusionOnVessel(opts: {
  vesselId: string;
  managerTier?: string | null;
}): Promise<{ include: boolean; reason: 'plus' | 'not_plus'; cap?: number }> {
  const tier =
    opts.managerTier != null
      ? opts.managerTier
      : await getVesselManagerSubscriptionTier(opts.vesselId);
  const include = shouldIncludePlusPremiumOnNewAssignment(tier);
  return { include, reason: include ? 'plus' : 'not_plus' };
}

/**
 * @deprecated Cap removed — always returns false (never block).
 */
export async function isPlusCrewInclusionFull(_vesselId: string): Promise<boolean> {
  return false;
}

/**
 * Effective boost for a crew member from vessel coverage.
 * Grandfathered boosts still apply until the assignment ends.
 */
export async function resolvePlusPremiumBoostForUser(
  userId: string,
): Promise<'premium' | null> {
  const { data: rows } = await supabaseAdmin
    .from('vessel_assignments')
    .select('vessel_id, plus_premium_included, grandfather_crew_boost, seat_billing_approved, created_at')
    .eq('user_id', userId)
    .is('end_date', null);

  const vesselIds = (rows || []).map((row) => row.vessel_id as string);
  const { data: coverageRows } = vesselIds.length
    ? await supabaseAdmin
        .from('vessel_plan_coverage_requests')
        .select('vessel_id, status, reviewed_at, updated_at, created_at')
        .eq('crew_user_id', userId)
        .eq('status', 'approved')
        .in('vessel_id', vesselIds)
    : { data: [] as Array<{
        vessel_id: string;
        status: string;
        reviewed_at: string | null;
        updated_at: string | null;
        created_at: string | null;
      }> };
  const coverageByVessel = new Map(
    (coverageRows || []).map((row) => [row.vessel_id as string, row]),
  );

  for (const row of rows || []) {
    if (row.grandfather_crew_boost) return 'premium';
    const plus = await vesselManagerIsPlus(row.vessel_id as string);
    if (!plus) continue;
    const coverage = coverageByVessel.get(row.vessel_id as string);
    if (
      row.plus_premium_included ||
      row.seat_billing_approved ||
      coverageApprovalCoversStay({
        status: coverage?.status,
        reviewedAt: coverage?.reviewed_at,
        updatedAt: coverage?.updated_at,
        createdAt: coverage?.created_at,
        stayCreatedAt: (row.created_at as string | null) ?? null,
      })
    ) {
      return 'premium';
    }
  }
  return null;
}

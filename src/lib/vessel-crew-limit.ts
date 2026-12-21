/**
 * Vessel crew seat helpers (no hard cap under the base + seat fee model).
 */

import { hasActiveSubscription } from '@/supabase/database/subscription-helpers';
import { listVesselSeatAssignments } from '@/lib/vessel-seats';

/**
 * Max active crew for UI/legacy checks. Seat pricing has no hard cap —
 * active vessel plans return Infinity so invites are never blocked.
 */
export function getVesselManagerCrewLimit(profileRow: unknown): number {
  if (!profileRow || !hasActiveSubscription(profileRow)) {
    return 0;
  }

  const tier = String(
    (profileRow as { subscription_tier?: string; subscriptionTier?: string }).subscription_tier ||
      (profileRow as { subscriptionTier?: string }).subscriptionTier ||
      '',
  )
    .toLowerCase()
    .trim();

  if (tier.startsWith('vessel_')) {
    return Number.POSITIVE_INFINITY;
  }
  return 0;
}

export async function getVesselCrewSeatSnapshot(vesselId: string): Promise<{
  billableSeats: number;
  totalAssigned: number;
  grandfathered: number;
}> {
  const rows = await listVesselSeatAssignments(vesselId);
  const grandfathered = rows.filter(row => row.grandfather).length;
  const billableSeats = rows.length;

  return {
    billableSeats,
    totalAssigned: rows.length,
    grandfathered,
  };
}

/**
 * @deprecated No hard crew cap. Always allows invites when subscribed.
 */
export async function canAddCrewToVessel(_vesselId: string): Promise<{
  allowed: boolean;
  reason?: string;
  billableSeats?: number;
}> {
  const snap = await getVesselCrewSeatSnapshot(_vesselId);
  return { allowed: true, billableSeats: snap.billableSeats };
}

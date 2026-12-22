/**
 * Vessel plan coverage requests: crew must be approved by the vessel account
 * before a personal subscription can pause under Vessel Professional / Fleet.
 */

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  sendVesselPlanCoverageDecisionEmail,
  sendVesselPlanCoverageRequestEmail,
} from '@/lib/subscription-emails';
import { managerForVessel } from '@/lib/crew-vessel-feature-boost.server';
import { coverageApprovalCoversStay } from '@/lib/vessel-stay-approval';

export type VesselPlanCoverageStatus = 'pending' | 'approved' | 'rejected';

export type VesselPlanCoverageRequest = {
  id: string;
  crew_user_id: string;
  vessel_id: string;
  vessel_name: string;
  vessel_manager_id: string | null;
  status: VesselPlanCoverageStatus;
  notes: string | null;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  vessel_notified_at: string | null;
  created_at: string;
  updated_at: string;
};

async function vesselMeta(vesselId: string): Promise<{
  name: string;
  managerId: string | null;
}> {
  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('name, vessel_manager_id')
    .eq('id', vesselId)
    .maybeSingle();

  let managerId = (vessel?.vessel_manager_id as string | null) || null;
  if (!managerId) {
    const manager = await managerForVessel(vesselId);
    managerId = manager?.id ?? null;
  }

  return {
    name: (vessel?.name as string | undefined)?.trim() || 'your vessel',
    managerId,
  };
}

export async function getCoverageRequest(
  crewUserId: string,
  vesselId: string,
): Promise<VesselPlanCoverageRequest | null> {
  const { data, error } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .select('*')
    .eq('crew_user_id', crewUserId)
    .eq('vessel_id', vesselId)
    .maybeSingle();

  if (error) {
    console.error('[plan-coverage] lookup failed', error);
    return null;
  }
  return (data as VesselPlanCoverageRequest | null) ?? null;
}

async function currentOpenStay(
  crewUserId: string,
  vesselId: string,
): Promise<{ id: string; created_at: string | null } | null> {
  const { data, error } = await supabaseAdmin
    .from('vessel_assignments')
    .select('id, created_at')
    .eq('user_id', crewUserId)
    .eq('vessel_id', vesselId)
    .is('end_date', null)
    .order('start_date', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error('[plan-coverage] open stay lookup failed', error);
    return null;
  }
  if (!data?.id) return null;
  return {
    id: data.id as string,
    created_at: (data.created_at as string | null) ?? null,
  };
}

export async function hasApprovedVesselPlanCoverage(
  crewUserId: string,
  vesselId: string,
): Promise<boolean> {
  const row = await getCoverageRequest(crewUserId, vesselId);
  if (row?.status !== 'approved') return false;
  const stay = await currentOpenStay(crewUserId, vesselId);
  if (!stay) return false;
  return coverageApprovalCoversStay({
    status: row.status,
    reviewedAt: row.reviewed_at,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
    stayCreatedAt: stay.created_at,
  });
}

/** Drop last stay's seat flags when this stay has not been approved yet. */
export async function resetStaleStayApprovals(
  crewUserId: string,
  vesselId: string,
): Promise<void> {
  const stay = await currentOpenStay(crewUserId, vesselId);
  if (!stay) return;
  const coverage = await getCoverageRequest(crewUserId, vesselId);
  const coverageStale =
    coverage?.status === 'approved' &&
    !coverageApprovalCoversStay({
      status: coverage.status,
      reviewedAt: coverage.reviewed_at,
      updatedAt: coverage.updated_at,
      createdAt: coverage.created_at,
      stayCreatedAt: stay.created_at,
    });
  if (!coverageStale) return;

  const { error } = await supabaseAdmin
    .from('vessel_assignments')
    .update({
      seat_billing_approved: false,
      plus_premium_included: false,
      grandfather_crew_boost: false,
    })
    .eq('id', stay.id);
  if (error) {
    console.error('[plan-coverage] Failed to clear stale seat approval', error);
  }
}

export async function crewHasOpenVesselAssignment(
  crewUserId: string,
  vesselId: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('vessel_assignments')
    .select('id')
    .eq('user_id', crewUserId)
    .eq('vessel_id', vesselId)
    .is('end_date', null)
    .maybeSingle();
  if (error) {
    console.error('[plan-coverage] assignment lookup failed', error);
    return false;
  }
  return !!data;
}

async function closeUnassignedCoverageRequest(
  requestId: string,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .update({
      status: 'rejected',
      notes: 'Closed because the crew member is no longer assigned to this vessel',
      rejection_reason: 'unassigned',
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', requestId)
    .in('status', ['pending', 'approved']);
  if (error) {
    console.error('[plan-coverage] Failed to close unassigned coverage request', error);
  }
}

export async function closeCoverageIfCrewUnassigned(
  crewUserId: string,
  vesselId: string,
): Promise<void> {
  if (await crewHasOpenVesselAssignment(crewUserId, vesselId)) return;
  const existing = await getCoverageRequest(crewUserId, vesselId);
  if (!existing || existing.status === 'rejected') return;
  await closeUnassignedCoverageRequest(existing.id);
}

function emailsMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = (a || '').trim().toLowerCase();
  const right = (b || '').trim().toLowerCase();
  return !!left && !!right && left === right;
}

/** Vessel accounts (and the manager) must never request coverage of themselves. */
async function isVesselSelfCoverageRequest(
  crewUserId: string,
  vesselId: string,
  managerId: string | null,
): Promise<boolean> {
  if (managerId && managerId === crewUserId) return true;
  if (await actorManagesVessel(crewUserId, vesselId)) return true;

  const { data: crew } = await supabaseAdmin
    .from('users')
    .select('email, role')
    .eq('id', crewUserId)
    .maybeSingle();

  const role = (crew?.role || '').toLowerCase();
  if (role === 'vessel' || role === 'admin') return true;

  if (!managerId) return false;
  const { data: manager } = await supabaseAdmin
    .from('users')
    .select('email')
    .eq('id', managerId)
    .maybeSingle();
  return emailsMatch(crew?.email, manager?.email);
}

async function closeSelfCoverageRequest(
  requestId: string,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .update({
      status: 'rejected',
      notes: 'Ignored: vessel account cannot request coverage of itself',
      rejection_reason: 'self',
      reviewed_at: new Date().toISOString(),
      vessel_notified_at: new Date().toISOString(),
    })
    .eq('id', requestId)
    .eq('status', 'pending');
  if (error) {
    console.error('[plan-coverage] Failed to close self coverage request', error);
  }
}

async function notifyVesselOfPendingRequest(args: {
  requestId: string;
  vesselId: string;
  vesselName: string;
  managerId: string | null;
  crewUserId: string;
  alreadyNotified: boolean;
}): Promise<void> {
  if (args.alreadyNotified || !args.managerId) return;
  if (args.crewUserId === args.managerId) return;

  const [{ data: manager }, { data: crew }] = await Promise.all([
    supabaseAdmin
      .from('users')
      .select('email, first_name')
      .eq('id', args.managerId)
      .maybeSingle(),
    supabaseAdmin
      .from('users')
      .select('email, first_name, last_name, username')
      .eq('id', args.crewUserId)
      .maybeSingle(),
  ]);

  if (!manager?.email) return;
  if (emailsMatch(crew?.email, manager.email)) return;

  const crewName =
    [crew?.first_name, crew?.last_name].filter(Boolean).join(' ').trim() ||
    crew?.username ||
    crew?.email ||
    'A crew member';

  try {
    await sendVesselPlanCoverageRequestEmail({
      toEmail: manager.email,
      vesselName: args.vesselName,
      crewName,
      crewEmail: crew?.email,
    });
    await supabaseAdmin
      .from('vessel_plan_coverage_requests')
      .update({ vessel_notified_at: new Date().toISOString() })
      .eq('id', args.requestId);
  } catch (error) {
    console.error('[plan-coverage] Failed to notify vessel', error);
  }
}

/**
 * Ensure a pending coverage request exists for this crew+vessel.
 * Does not overwrite an approved row. Re-opens rejected → pending.
 */
export async function ensurePendingVesselPlanCoverageRequest(args: {
  crewUserId: string;
  vesselId: string;
  notes?: string | null;
}): Promise<{
  request: VesselPlanCoverageRequest | null;
  status: VesselPlanCoverageStatus | 'noop';
  created: boolean;
}> {
  const meta = await vesselMeta(args.vesselId);
  if (await isVesselSelfCoverageRequest(args.crewUserId, args.vesselId, meta.managerId)) {
    const existing = await getCoverageRequest(args.crewUserId, args.vesselId);
    if (existing?.status === 'pending') {
      await closeSelfCoverageRequest(existing.id);
    }
    return { request: null, status: 'noop', created: false };
  }

  const existing = await getCoverageRequest(args.crewUserId, args.vesselId);
  if (existing?.status === 'approved') {
    if (await hasApprovedVesselPlanCoverage(args.crewUserId, args.vesselId)) {
      return { request: existing, status: 'approved', created: false };
    }
    // Last stay's approval does not carry over. Ask the vessel again.
  }
  if (existing?.status === 'pending') {
    await notifyVesselOfPendingRequest({
      requestId: existing.id,
      vesselId: args.vesselId,
      vesselName: existing.vessel_name,
      managerId: existing.vessel_manager_id,
      crewUserId: args.crewUserId,
      alreadyNotified: !!existing.vessel_notified_at,
    });
    return { request: existing, status: 'pending', created: false };
  }

  const payload = {
    crew_user_id: args.crewUserId,
    vessel_id: args.vesselId,
    vessel_name: meta.name,
    vessel_manager_id: meta.managerId,
    status: 'pending' as const,
    notes: args.notes ?? null,
    rejection_reason: null,
    reviewed_by: null,
    reviewed_at: null,
    vessel_notified_at: null,
  };

  if (existing) {
    const { data, error } = await supabaseAdmin
      .from('vessel_plan_coverage_requests')
      .update(payload)
      .eq('id', existing.id)
      .select('*')
      .single();
    if (error || !data) {
      console.error('[plan-coverage] Failed to re-open request', error);
      return { request: null, status: 'noop', created: false };
    }
    const request = data as VesselPlanCoverageRequest;
    await notifyVesselOfPendingRequest({
      requestId: request.id,
      vesselId: args.vesselId,
      vesselName: request.vessel_name,
      managerId: request.vessel_manager_id,
      crewUserId: args.crewUserId,
      alreadyNotified: false,
    });
    return { request, status: 'pending', created: false };
  }

  const { data, error } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .insert(payload)
    .select('*')
    .single();

  if (error || !data) {
    console.error('[plan-coverage] Failed to create request', error);
    return { request: null, status: 'noop', created: false };
  }

  const request = data as VesselPlanCoverageRequest;
  await notifyVesselOfPendingRequest({
    requestId: request.id,
    vesselId: args.vesselId,
    vesselName: request.vessel_name,
    managerId: request.vessel_manager_id,
    crewUserId: args.crewUserId,
    alreadyNotified: false,
  });
  return { request, status: 'pending', created: true };
}

/** Vessel-initiated joins (invite crew) — coverage is approved immediately. */
export async function approveVesselPlanCoverageForInvite(args: {
  crewUserId: string;
  vesselId: string;
  reviewedBy?: string | null;
  notes?: string | null;
}): Promise<VesselPlanCoverageRequest | null> {
  const meta = await vesselMeta(args.vesselId);
  const now = new Date().toISOString();
  const payload = {
    crew_user_id: args.crewUserId,
    vessel_id: args.vesselId,
    vessel_name: meta.name,
    vessel_manager_id: meta.managerId,
    status: 'approved' as const,
    notes: args.notes ?? 'Auto-approved when vessel invited this crew member',
    rejection_reason: null,
    reviewed_by: args.reviewedBy || meta.managerId,
    reviewed_at: now,
    vessel_notified_at: now,
  };

  const existing = await getCoverageRequest(args.crewUserId, args.vesselId);
  if (existing) {
    const { data, error } = await supabaseAdmin
      .from('vessel_plan_coverage_requests')
      .update(payload)
      .eq('id', existing.id)
      .select('*')
      .single();
    if (error) {
      console.error('[plan-coverage] invite approve update failed', error);
      return null;
    }
    return data as VesselPlanCoverageRequest;
  }

  const { data, error } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .insert(payload)
    .select('*')
    .single();
  if (error) {
    console.error('[plan-coverage] invite approve insert failed', error);
    return null;
  }
  return data as VesselPlanCoverageRequest;
}

export async function decideVesselPlanCoverageRequest(args: {
  requestId: string;
  actorUserId: string;
  action: 'approve' | 'reject';
  rejectionReason?: string | null;
}): Promise<{
  request: VesselPlanCoverageRequest | null;
  error?: string;
}> {
  const { data: request, error } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .select('*')
    .eq('id', args.requestId)
    .eq('status', 'pending')
    .maybeSingle();

  if (error || !request) {
    return { request: null, error: 'Request not found or already processed' };
  }

  const row = request as VesselPlanCoverageRequest;
  const canManage =
    row.vessel_manager_id === args.actorUserId ||
    (await actorManagesVessel(args.actorUserId, row.vessel_id));

  if (!canManage) {
    const { data: actor } = await supabaseAdmin
      .from('users')
      .select('role')
      .eq('id', args.actorUserId)
      .maybeSingle();
    if ((actor?.role || '').toLowerCase() !== 'admin') {
      return { request: null, error: 'Forbidden' };
    }
  }

  if (args.action === 'approve') {
    const assigned = await crewHasOpenVesselAssignment(row.crew_user_id, row.vessel_id);
    if (!assigned) {
      await closeUnassignedCoverageRequest(row.id);
      return {
        request: null,
        error: 'Crew member is not currently assigned to this vessel',
      };
    }
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .update({
      status: args.action === 'approve' ? 'approved' : 'rejected',
      reviewed_by: args.actorUserId,
      reviewed_at: now,
      rejection_reason:
        args.action === 'reject' ? args.rejectionReason?.trim() || null : null,
    })
    .eq('id', args.requestId)
    .select('*')
    .single();

  if (updateError || !updated) {
    console.error('[plan-coverage] decide update failed', updateError);
    return { request: null, error: 'Failed to update request' };
  }

  const decided = updated as VesselPlanCoverageRequest;
  const { data: crew } = await supabaseAdmin
    .from('users')
    .select('email, first_name')
    .eq('id', decided.crew_user_id)
    .maybeSingle();

  if (crew?.email) {
    try {
      await sendVesselPlanCoverageDecisionEmail({
        toEmail: crew.email,
        firstName: crew.first_name,
        vesselName: decided.vessel_name,
        approved: args.action === 'approve',
        rejectionReason: decided.rejection_reason,
      });
    } catch (err) {
      console.error('[plan-coverage] decision email failed', err);
    }
  }

  return { request: decided };
}

async function actorManagesVessel(
  actorUserId: string,
  vesselId: string,
): Promise<boolean> {
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('role, active_vessel_id')
    .eq('id', actorUserId)
    .maybeSingle();

  if ((user?.role || '').toLowerCase() === 'vessel' && user?.active_vessel_id === vesselId) {
    return true;
  }

  const { data: managed } = await supabaseAdmin
    .from('vessels')
    .select('id')
    .eq('id', vesselId)
    .eq('vessel_manager_id', actorUserId)
    .maybeSingle();

  return !!managed;
}

export async function listPendingCoverageForVessel(
  vesselId: string,
): Promise<VesselPlanCoverageRequest[]> {
  const { data, error } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .select('*')
    .eq('vessel_id', vesselId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[plan-coverage] list pending failed', error);
    return [];
  }
  return omitUnassignedCoverageRequests(
    await omitSelfCoverageRequests((data || []) as VesselPlanCoverageRequest[]),
  );
}

/** Pending requests across every vessel this login manages (RLS-safe on client). */
export async function listPendingCoverageForManager(
  managerUserId: string,
): Promise<VesselPlanCoverageRequest[]> {
  const vesselIds = new Set<string>();

  const { data: caller } = await supabaseAdmin
    .from('users')
    .select('role, active_vessel_id')
    .eq('id', managerUserId)
    .maybeSingle();

  if (
    (caller?.role || '').toLowerCase() === 'vessel' &&
    caller?.active_vessel_id
  ) {
    vesselIds.add(caller.active_vessel_id as string);
  }

  const { data: managed } = await supabaseAdmin
    .from('vessels')
    .select('id')
    .eq('vessel_manager_id', managerUserId);

  for (const row of managed || []) {
    if (row.id) vesselIds.add(row.id as string);
  }

  if (!vesselIds.size) return [];

  const { data, error } = await supabaseAdmin
    .from('vessel_plan_coverage_requests')
    .select('*')
    .in('vessel_id', [...vesselIds])
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[plan-coverage] list pending for manager failed', error);
    return [];
  }
  return omitUnassignedCoverageRequests(
    await omitSelfCoverageRequests((data || []) as VesselPlanCoverageRequest[]),
  );
}

async function omitUnassignedCoverageRequests(
  rows: VesselPlanCoverageRequest[],
): Promise<VesselPlanCoverageRequest[]> {
  const kept: VesselPlanCoverageRequest[] = [];
  for (const row of rows) {
    if (await crewHasOpenVesselAssignment(row.crew_user_id, row.vessel_id)) {
      kept.push(row);
      continue;
    }
    await closeUnassignedCoverageRequest(row.id);
  }
  return kept;
}

async function omitSelfCoverageRequests(
  rows: VesselPlanCoverageRequest[],
): Promise<VesselPlanCoverageRequest[]> {
  const kept: VesselPlanCoverageRequest[] = [];
  for (const row of rows) {
    if (
      await isVesselSelfCoverageRequest(
        row.crew_user_id,
        row.vessel_id,
        row.vessel_manager_id,
      )
    ) {
      await closeSelfCoverageRequest(row.id);
      continue;
    }
    kept.push(row);
  }
  return kept;
}

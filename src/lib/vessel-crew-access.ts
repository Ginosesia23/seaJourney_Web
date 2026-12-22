export const VESSEL_PLAN_ACCESS_MARKER = '[vessel-plan-coverage]';
export const VESSEL_JOIN_ACCESS_MARKER = '[vessel-join-approval]';

export function isAutoGrantedVesselAccessNote(notes: string | null | undefined): boolean {
  return String(notes || '').includes(VESSEL_PLAN_ACCESS_MARKER);
}

export function isJoinGrantedVesselAccessNote(notes: string | null | undefined): boolean {
  return String(notes || '').includes(VESSEL_JOIN_ACCESS_MARKER);
}

export function isVesselManagedAccessNote(notes: string | null | undefined): boolean {
  return isAutoGrantedVesselAccessNote(notes) || isJoinGrantedVesselAccessNote(notes);
}

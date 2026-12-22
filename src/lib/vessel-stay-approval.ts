/**
 * Seat and coverage approval belong to one stay on a vessel.
 * A later rejoin must be approved again — last time's approval does not carry over.
 */

function timestampMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export type CoverageStayApproval = {
  status?: string | null;
  reviewedAt?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
  stayCreatedAt?: string | null;
};

/** True only when this coverage approval was given during the current stay. */
export function coverageApprovalCoversStay(args: CoverageStayApproval): boolean {
  if ((args.status || '').toLowerCase() !== 'approved') return false;
  const stayStarted = timestampMs(args.stayCreatedAt);
  const approvedAt =
    timestampMs(args.reviewedAt) ??
    timestampMs(args.updatedAt) ??
    timestampMs(args.createdAt);
  if (stayStarted == null || approvedAt == null) return false;
  return approvedAt >= stayStarted;
}

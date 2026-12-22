/**
 * A vessel may open an active crew member's profile only after approving
 * that join. Past members keep record access for documents and testimonials.
 */

export function vesselCanOpenCrewProfile(opts: {
  assignmentActive: boolean;
  joinApproved: boolean;
}): boolean {
  if (!opts.assignmentActive) return true;
  return opts.joinApproved;
}

/** Vessel approval of the current stay also unlocks this vessel's crew records. */
export function vesselHasCrewDataAccess(opts: {
  assignmentActive: boolean;
  joinApproved: boolean;
  accessRequestApproved: boolean;
}): boolean {
  if (opts.assignmentActive) return opts.joinApproved;
  return opts.accessRequestApproved;
}

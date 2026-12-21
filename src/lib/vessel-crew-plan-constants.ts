/**
 * Vessel plans where assigned crew may pause personal billing after explicit
 * vessel approval (opt-in). Do not auto-pause on Plus — crew with their own
 * Premium keep billing unless they opt in via coverage approval.
 */
export const VESSEL_PLANS_THAT_PAUSE_CREW_BILLING = new Set<string>([
  'vessel_plus',
  'vessel_basic',
  'vessel_pro',
  'vessel_fleet',
]);

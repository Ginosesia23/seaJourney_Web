/**
 * Side effects when the Onboard Tracker marks a crew member off / on board:
 *   - open/close tagged `crew_leave_periods`
 *   - mirror leave onto the crew member's `daily_state_logs` as `on-leave`
 *     so their calendar (and the vessel-side crew calendar) shows time away
 *     instead of the vessel's underway / in-port state
 *   - push / inbox notify the crew member
 *
 * Log notes use `ONBOARD_TOGGLE_LEAVE_MARKER` so AIS sync treats them as
 * manual overrides and does not clobber leave with underway/etc.
 */

import { addDays, format, parseISO, startOfDay } from 'date-fns';

import { manualSignOffOverrideUntil, ONBOARD_TOGGLE_LEAVE_MARKER } from '@/lib/crew-rotation';
import { crewDailyStateOnboardIntent } from '@/lib/crew-rotation/crew-onboard-sync';
import { sendUserNotification } from '@/lib/notifications/send-user-notification';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

async function refreshVesselAisEntitlementSafe(vesselId: string): Promise<void> {
  try {
    const { refreshVesselAisEntitlement } = await import(
      '@/lib/ais/vessel-ais-entitlement'
    );
    await refreshVesselAisEntitlement(vesselId);
  } catch (err) {
    console.warn('[onboard-leave] AIS entitlement refresh failed', vesselId, err);
  }
}

/** How far ahead we pre-write on-leave days when a leave end is far away
 *  (manual sign-off uses a 10-year sentinel). Open leave is extended by
 *  rotation sync so later months stay on leave. */
export const ONBOARD_LEAVE_LOG_HORIZON_DAYS = 366;

export const ONBOARD_TOGGLE_LOG_NOTE = `${ONBOARD_TOGGLE_LEAVE_MARKER} Off-board via Onboard Tracker`;

/** Written by crew AIS sync when carrying leave forward / forced off-board. */
export const AIS_LEAVE_PAUSE_LOG_NOTE =
  'On leave — AIS sea-service paused until an onboard state is set.';

/** Local calendar day — used for Onboard Tracker UI windows. */
function todayIso(from: Date = new Date()): string {
  return format(startOfDay(from), 'yyyy-MM-dd');
}

/** UTC calendar day — must match AIS `logDateForLiveAisSync`. */
function todayIsoUtc(from: Date = new Date()): string {
  return from.toISOString().slice(0, 10);
}

function eachDateInclusive(startIso: string, endIso: string): string[] {
  const start = startOfDay(parseISO(startIso));
  const end = startOfDay(parseISO(endIso));
  if (end < start) return [];
  const out: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    out.push(format(cursor, 'yyyy-MM-dd'));
    cursor = addDays(cursor, 1);
  }
  return out;
}

export async function hasApprovedSeaTimeAccess(
  crewUserId: string,
  vesselId: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('vessel_sea_time_access_requests')
    .select('id')
    .eq('crew_user_id', crewUserId)
    .eq('vessel_id', vesselId)
    .eq('status', 'approved')
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn('[onboard-leave] access lookup failed', error.message);
  } else if (data) {
    return true;
  }

  const { isCrewUnderVesselSubscription } = await import(
    '@/lib/vessel-crew-access.server'
  );
  return isCrewUnderVesselSubscription(crewUserId, vesselId);
}

export async function openOrExtendOnboardToggleLeave(args: {
  crewUserId: string;
  vesselId: string;
  vesselUserId: string;
  leaveEndIso: string;
  startIso?: string;
}): Promise<{ action: 'inserted' | 'extended' | 'unchanged' | 'error'; id?: string }> {
  const startIso = args.startIso ?? todayIso();
  const { data: openLeaves, error: fetchErr } = await supabaseAdmin
    .from('crew_leave_periods')
    .select('id, end_date')
    .eq('crew_user_id', args.crewUserId)
    .eq('vessel_id', args.vesselId)
    .gte('end_date', startIso)
    .like('notes', `${ONBOARD_TOGGLE_LEAVE_MARKER}%`)
    .order('start_date', { ascending: false })
    .limit(1);

  if (fetchErr) {
    console.warn('[onboard-leave] open leave lookup failed', fetchErr.message);
    return { action: 'error' };
  }

  const open = openLeaves?.[0];
  if (open) {
    if (open.end_date < args.leaveEndIso) {
      const { error } = await supabaseAdmin
        .from('crew_leave_periods')
        .update({ end_date: args.leaveEndIso })
        .eq('id', open.id);
      if (error) {
        console.warn('[onboard-leave] extend leave failed', error.message);
        return { action: 'error', id: open.id };
      }
      return { action: 'extended', id: open.id };
    }
    return { action: 'unchanged', id: open.id };
  }

  const { data: inserted, error } = await supabaseAdmin
    .from('crew_leave_periods')
    .insert({
      crew_user_id: args.crewUserId,
      vessel_id: args.vesselId,
      vessel_user_id: args.vesselUserId,
      start_date: startIso,
      end_date: args.leaveEndIso,
      notes: ONBOARD_TOGGLE_LOG_NOTE,
    })
    .select('id')
    .maybeSingle();

  if (error) {
    console.warn('[onboard-leave] insert leave failed', error.message);
    return { action: 'error' };
  }
  return { action: 'inserted', id: inserted?.id };
}

export async function closeOnboardToggleLeave(args: {
  crewUserId: string;
  vesselId: string;
  asOfIso?: string;
}): Promise<{ action: 'deleted' | 'closed' | 'none' | 'error' }> {
  const asOf = args.asOfIso ?? todayIso();
  const { data: openLeaves, error: fetchErr } = await supabaseAdmin
    .from('crew_leave_periods')
    .select('id, start_date, end_date')
    .eq('crew_user_id', args.crewUserId)
    .eq('vessel_id', args.vesselId)
    .gte('end_date', asOf)
    .like('notes', `${ONBOARD_TOGGLE_LEAVE_MARKER}%`)
    .order('start_date', { ascending: false })
    .limit(1);

  if (fetchErr) {
    console.warn('[onboard-leave] close leave lookup failed', fetchErr.message);
    return { action: 'error' };
  }

  const open = openLeaves?.[0];
  if (!open) return { action: 'none' };

  if (open.start_date >= asOf) {
    const { error } = await supabaseAdmin
      .from('crew_leave_periods')
      .delete()
      .eq('id', open.id);
    if (error) {
      console.warn('[onboard-leave] delete leave failed', error.message);
      return { action: 'error' };
    }
    return { action: 'deleted' };
  }

  const yesterdayIso = format(addDays(parseISO(asOf), -1), 'yyyy-MM-dd');
  const { error } = await supabaseAdmin
    .from('crew_leave_periods')
    .update({ end_date: yesterdayIso })
    .eq('id', open.id);
  if (error) {
    console.warn('[onboard-leave] close leave failed', error.message);
    return { action: 'error' };
  }
  return { action: 'closed' };
}

/**
 * Mirror onboard-toggle leave onto the crew member's daily_state_logs so
 * their own calendar / sea-time record shows On Leave (not the vessel state).
 */
export async function applyOnboardToggleToCrewLogs(args: {
  crewUserId: string;
  vesselId: string;
  /** true = back on board (clear future toggle leave logs) */
  onboard: boolean;
  leaveEndIso?: string | null;
  /** First day to write. Defaults to today (do not rewrite past days). */
  startIso?: string | null;
}): Promise<{
  applied: boolean;
  daysTouched: number;
  skipped?: 'noop';
}> {
  // Prefer the earlier of local vs UTC "today" so leave fill/clear covers the
  // AIS UTC day even when the server process TZ differs from UTC.
  const todayLocal = todayIso();
  const todayUtc = todayIsoUtc();
  const today = todayLocal <= todayUtc ? todayLocal : todayUtc;

  if (args.onboard) {
    // Clear today and future days that we wrote with the toggle marker,
    // plus today's on-leave even if the crew wrote it themselves.
    const clearFrom = today;
    const [{ data: rows, error }, { data: todayLeave, error: todayErr }] =
      await Promise.all([
        supabaseAdmin
          .from('daily_state_logs')
          .select('id, date, notes')
          .eq('user_id', args.crewUserId)
          .eq('vessel_id', args.vesselId)
          .gte('date', clearFrom)
          .like('notes', `${ONBOARD_TOGGLE_LEAVE_MARKER}%`),
        supabaseAdmin
          .from('daily_state_logs')
          .select('id')
          .eq('user_id', args.crewUserId)
          .eq('vessel_id', args.vesselId)
          .in('date', Array.from(new Set([todayLocal, todayUtc])))
          .eq('state', 'on-leave'),
      ]);

    if (error || todayErr) {
      console.warn(
        '[onboard-leave] clear logs lookup failed',
        error?.message || todayErr?.message,
      );
      return { applied: false, daysTouched: 0 };
    }

    const ids = Array.from(
      new Set([
        ...(rows ?? []).map((r) => r.id as string),
        ...(todayLeave ?? []).map((r) => r.id as string),
      ]),
    );
    if (ids.length === 0) {
      return { applied: true, daysTouched: 0, skipped: 'noop' };
    }

    const { error: delErr } = await supabaseAdmin
      .from('daily_state_logs')
      .delete()
      .in('id', ids);

    if (delErr) {
      console.warn('[onboard-leave] clear logs failed', delErr.message);
      return { applied: false, daysTouched: 0 };
    }
    void refreshVesselAisEntitlementSafe(args.vesselId);
    return { applied: true, daysTouched: ids.length };
  }

  // Off-board → write on-leave so crew calendars show time away instead of
  // the vessel state. Cap to a rolling window; rotation sync extends later months.
  const start =
    args.startIso && args.startIso <= today ? args.startIso : today;
  const windowStart = format(
    addDays(parseISO(today), -(ONBOARD_LEAVE_LOG_HORIZON_DAYS - 1)),
    'yyyy-MM-dd',
  );
  const windowEnd = format(
    addDays(parseISO(today), ONBOARD_LEAVE_LOG_HORIZON_DAYS),
    'yyyy-MM-dd',
  );
  const fillStart = start > windowStart ? start : windowStart;
  const leaveEnd =
    args.leaveEndIso && args.leaveEndIso >= fillStart
      ? args.leaveEndIso
      : windowEnd;
  const fillEnd = leaveEnd < windowEnd ? leaveEnd : windowEnd;
  const dates = eachDateInclusive(fillStart, fillEnd);
  if (dates.length === 0) {
    return { applied: false, daysTouched: 0, skipped: 'noop' };
  }

  const rows = dates.map((date) => ({
    user_id: args.crewUserId,
    vessel_id: args.vesselId,
    date,
    state: 'on-leave',
    notes: ONBOARD_TOGGLE_LOG_NOTE,
  }));

  const { error: upsertErr } = await supabaseAdmin
    .from('daily_state_logs')
    .upsert(rows, { onConflict: 'user_id,vessel_id,date' });

  if (upsertErr) {
    console.warn('[onboard-leave] upsert on-leave logs failed', upsertErr.message);
    return { applied: false, daysTouched: 0 };
  }

  void refreshVesselAisEntitlementSafe(args.vesselId);
  return { applied: true, daysTouched: rows.length };
}

/** Fill on-leave logs for every open toggle leave on a vessel.
 *  Used by rotation sync so later months stay on leave on crew calendars. */
export async function ensureTodayOnLeaveForOpenToggleLeaves(
  vesselId: string,
): Promise<number> {
  const today = todayIso();
  const { data: openLeaves, error } = await supabaseAdmin
    .from('crew_leave_periods')
    .select('crew_user_id, start_date, end_date')
    .eq('vessel_id', vesselId)
    .lte('start_date', today)
    .gte('end_date', today)
    .like('notes', `${ONBOARD_TOGGLE_LEAVE_MARKER}%`);

  if (error || !openLeaves?.length) return 0;

  let touched = 0;
  for (const leave of openLeaves) {
    const crewUserId = leave.crew_user_id as string;
    if (!(await hasApprovedSeaTimeAccess(crewUserId, vesselId))) continue;
    const result = await applyOnboardToggleToCrewLogs({
      crewUserId,
      vesselId,
      onboard: false,
      startIso: (leave.start_date as string) || today,
      leaveEndIso: leave.end_date as string,
    });
    if (result.applied) touched += result.daysTouched;
  }
  return touched;
}

/**
 * Crew logged their own daily state. Mirror that onto the vessel
 * Onboard Tracker: on-leave → off-board; returning from toggle leave → onboard.
 */
export async function syncOnboardFromCrewDailyState(args: {
  crewUserId: string;
  vesselId: string;
  dateIso: string;
  state: string;
}): Promise<{
  synced: boolean;
  onboard?: boolean;
  intent: ReturnType<typeof crewDailyStateOnboardIntent>;
  reason?: string;
}> {
  const { data: profile } = await supabaseAdmin
    .from('users')
    .select('role')
    .eq('id', args.crewUserId)
    .maybeSingle();

  const hasOpenToggleLeave = await hasOpenOnboardToggleLeave(
    args.crewUserId,
    args.vesselId,
    args.dateIso,
  );
  const intent = crewDailyStateOnboardIntent({
    todayIso: todayIso(),
    todayIsoAlt: todayIsoUtc(),
    dateIso: args.dateIso,
    state: args.state,
    hasOpenToggleLeave,
    isVesselAccount: String(profile?.role || '').toLowerCase() === 'vessel',
  });

  if (intent === 'none') {
    return { synced: false, intent, reason: 'noop' };
  }

  const { data: assignment } = await supabaseAdmin
    .from('vessel_assignments')
    .select('id, onboard')
    .eq('user_id', args.crewUserId)
    .eq('vessel_id', args.vesselId)
    .is('end_date', null)
    .maybeSingle();

  if (!assignment) {
    return { synced: false, intent, reason: 'no_assignment' };
  }

  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('vessel_manager_id')
    .eq('id', args.vesselId)
    .maybeSingle();

  const onboard = intent === 'mark_on';
  const { error: updateErr } = await supabaseAdmin
    .from('vessel_assignments')
    .update({
      onboard,
      onboard_override_until: onboard
        ? null
        : manualSignOffOverrideUntil().toISOString(),
    })
    .eq('id', assignment.id);

  if (updateErr) {
    console.warn('[onboard-leave] crew→vessel assignment update failed', updateErr.message);
    return { synced: false, intent, reason: 'assignment_update_failed' };
  }

  if (onboard) {
    await closeOnboardToggleLeave({
      crewUserId: args.crewUserId,
      vesselId: args.vesselId,
      asOfIso: args.dateIso,
    });
    // Clear future tracker leave logs and resume AIS entitlement.
    await applyOnboardToggleToCrewLogs({
      crewUserId: args.crewUserId,
      vesselId: args.vesselId,
      onboard: true,
    });
  } else {
    const leaveEndIso = format(manualSignOffOverrideUntil(), 'yyyy-MM-dd');
    await openOrExtendOnboardToggleLeave({
      crewUserId: args.crewUserId,
      vesselId: args.vesselId,
      vesselUserId: (vessel?.vessel_manager_id as string) || args.crewUserId,
      leaveEndIso,
      startIso: args.dateIso,
    });
    // Same path as Onboard Tracker: pre-fill on-leave days so AIS cannot keep
    // writing vessel underway/at-anchor onto the crew calendar while away.
    await applyOnboardToggleToCrewLogs({
      crewUserId: args.crewUserId,
      vesselId: args.vesselId,
      onboard: false,
      startIso: args.dateIso,
      leaveEndIso,
    });
  }

  return { synced: true, intent, onboard };
}

export async function notifyCrewOnboardChange(args: {
  crewUserId: string;
  vesselId: string;
  onboard: boolean;
  crewLogsSynced?: boolean;
}): Promise<void> {
  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('name')
    .eq('id', args.vesselId)
    .maybeSingle();
  const vesselName = (vessel?.name as string) || 'your vessel';

  const title = args.onboard ? 'Back on board' : 'You are now on leave';
  const body = args.onboard
    ? args.crewLogsSynced
      ? `${vesselName} marked you as back on board. Your leave period has been closed.`
      : `${vesselName} marked you as back on board.`
    : args.crewLogsSynced
      ? `${vesselName} marked you as off board. Your sea-time record is now counting this time as on leave.`
      : `${vesselName} marked you as off board.`;

  await sendUserNotification({
    userId: args.crewUserId,
    title,
    body,
    kind: 'sea_time',
    metadata: {
      vesselId: args.vesselId,
      vesselName,
      onboard: args.onboard,
      source: 'onboard_tracker',
      route: '/dashboard/current',
    },
  });
}

/** True when an open onboard-toggle leave covers `dateIso` for this crew/vessel. */
export async function hasOpenOnboardToggleLeave(
  crewUserId: string,
  vesselId: string,
  dateIso: string = todayIsoUtc(),
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('crew_leave_periods')
    .select('id')
    .eq('crew_user_id', crewUserId)
    .eq('vessel_id', vesselId)
    .lte('start_date', dateIso)
    .gte('end_date', dateIso)
    .like('notes', `${ONBOARD_TOGGLE_LEAVE_MARKER}%`)
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn('[onboard-leave] open leave check failed', error.message);
    return false;
  }
  return !!data;
}

/** Any leave period covering the date (toggle or planner) for this crew/vessel. */
export async function hasCoveringLeavePeriod(
  crewUserId: string,
  vesselId: string,
  dateIso: string = todayIsoUtc(),
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('crew_leave_periods')
    .select('id')
    .eq('crew_user_id', crewUserId)
    .eq('vessel_id', vesselId)
    .lte('start_date', dateIso)
    .gte('end_date', dateIso)
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn('[onboard-leave] leave period check failed', error.message);
    return false;
  }
  return !!data;
}

/**
 * True when AIS / daily sync should force `on-leave` for this crew today:
 * a covering leave period, or an explicit Onboard Tracker sign-off
 * (`onboard=false` with an active `onboard_override_until`).
 *
 * Important: `vessel_assignments.onboard` defaults to `false`. That alone must
 * NOT force leave — otherwise every crew never toggled "on" gets stamped
 * on-leave by the AIS cron.
 */
export async function shouldForceOnLeaveFromOnboardTracker(
  crewUserId: string,
  vesselId: string,
  dateIso: string = todayIsoUtc(),
): Promise<boolean> {
  if (await hasCoveringLeavePeriod(crewUserId, vesselId, dateIso)) {
    return true;
  }

  const { data, error } = await supabaseAdmin
    .from('vessel_assignments')
    .select('onboard, onboard_override_until')
    .eq('user_id', crewUserId)
    .eq('vessel_id', vesselId)
    .is('end_date', null)
    .maybeSingle();

  if (error || !data) return false;
  if (data.onboard !== false || !data.onboard_override_until) return false;
  return new Date(data.onboard_override_until as string) > new Date();
}

/**
 * True when a daily log looks like an Onboard Tracker leave stamp that is no
 * longer backed by a leave period or active off-board override (e.g. written
 * when we incorrectly treated default onboard=false as leave).
 */
function looksLikeSystemLeaveStamp(notes: string | null | undefined): boolean {
  if (typeof notes !== 'string') return false;
  return (
    notes.startsWith(ONBOARD_TOGGLE_LEAVE_MARKER) ||
    notes === AIS_LEAVE_PAUSE_LOG_NOTE ||
    notes.startsWith(AIS_LEAVE_PAUSE_LOG_NOTE)
  );
}

export async function isSpuriousOnboardToggleLeaveLog(args: {
  crewUserId: string;
  vesselId: string;
  dateIso: string;
  state: string | null | undefined;
  notes: string | null | undefined;
}): Promise<boolean> {
  if (args.state !== 'on-leave') return false;
  if (!looksLikeSystemLeaveStamp(args.notes)) return false;
  const stillForced = await shouldForceOnLeaveFromOnboardTracker(
    args.crewUserId,
    args.vesselId,
    args.dateIso,
  );
  return !stillForced;
}

/**
 * Admin force-resume: end every leave period that still covers or starts on/after
 * today, delete on-leave daily logs from today forward on this vessel, and clear
 * today's on-leave on any vessel (eligibility treats any-vessel leave as pause).
 */
export async function forceEndCrewLeaveForAisResume(args: {
  crewUserId: string;
  vesselId: string;
  asOfIso?: string;
}): Promise<{
  periodsClosed: number;
  periodsDeleted: number;
  logsCleared: number;
  todayDates: string[];
}> {
  const todayLocal = todayIso();
  const todayUtc = todayIsoUtc();
  // Earliest "today" so local/UTC boundary cannot leave a live on-leave row.
  const asOf =
    args.asOfIso ??
    (todayLocal <= todayUtc ? todayLocal : todayUtc);
  const todayDates = Array.from(new Set([todayLocal, todayUtc, asOf]));
  const yesterdayIso = format(addDays(parseISO(asOf), -1), 'yyyy-MM-dd');

  const { data: periods, error: periodErr } = await supabaseAdmin
    .from('crew_leave_periods')
    .select('id, start_date, end_date')
    .eq('crew_user_id', args.crewUserId)
    .eq('vessel_id', args.vesselId)
    .gte('end_date', asOf);

  if (periodErr) {
    console.warn(
      '[onboard-leave] force-end leave lookup failed',
      periodErr.message,
    );
  }

  let periodsClosed = 0;
  let periodsDeleted = 0;
  for (const row of periods ?? []) {
    const id = row.id as string;
    const start = row.start_date as string;
    if (start >= asOf) {
      const { error } = await supabaseAdmin
        .from('crew_leave_periods')
        .delete()
        .eq('id', id);
      if (error) {
        console.warn('[onboard-leave] force delete leave failed', error.message);
        continue;
      }
      periodsDeleted += 1;
    } else {
      const { error } = await supabaseAdmin
        .from('crew_leave_periods')
        .update({ end_date: yesterdayIso })
        .eq('id', id);
      if (error) {
        console.warn('[onboard-leave] force close leave failed', error.message);
        continue;
      }
      periodsClosed += 1;
    }
  }

  // This vessel: today forward.
  const { data: vesselLeaveLogs, error: vesselLogsErr } = await supabaseAdmin
    .from('daily_state_logs')
    .select('id')
    .eq('user_id', args.crewUserId)
    .eq('vessel_id', args.vesselId)
    .gte('date', asOf)
    .eq('state', 'on-leave');

  if (vesselLogsErr) {
    console.warn(
      '[onboard-leave] force clear leave logs lookup failed',
      vesselLogsErr.message,
    );
  }

  // Any vessel: local/UTC "today" only — stops cross-vessel anyLeaveToday gate.
  const { data: todayLeaveAnyVessel, error: todayAnyErr } = await supabaseAdmin
    .from('daily_state_logs')
    .select('id')
    .eq('user_id', args.crewUserId)
    .in('date', todayDates)
    .eq('state', 'on-leave');

  if (todayAnyErr) {
    console.warn(
      '[onboard-leave] force clear today-any-vessel leave failed',
      todayAnyErr.message,
    );
  }

  const ids = Array.from(
    new Set([
      ...(vesselLeaveLogs ?? []).map((r) => r.id as string),
      ...(todayLeaveAnyVessel ?? []).map((r) => r.id as string),
    ]),
  );

  if (ids.length === 0) {
    void refreshVesselAisEntitlementSafe(args.vesselId);
    return { periodsClosed, periodsDeleted, logsCleared: 0, todayDates };
  }

  const { error: delErr } = await supabaseAdmin
    .from('daily_state_logs')
    .delete()
    .in('id', ids);

  if (delErr) {
    console.warn('[onboard-leave] force clear leave logs failed', delErr.message);
    return { periodsClosed, periodsDeleted, logsCleared: 0, todayDates };
  }

  void refreshVesselAisEntitlementSafe(args.vesselId);
  return { periodsClosed, periodsDeleted, logsCleared: ids.length, todayDates };
}

/**
 * Remove Onboard Tracker leave stamps that are no longer backed by a leave
 * period or active off-board override (repairs false on-leave from treating
 * default onboard=false as leave). Does not touch user-set on-leave days.
 */
export async function clearSpuriousOnboardToggleLeaveLogs(args: {
  crewUserId: string;
  vesselId: string;
  /** Inclusive start date (defaults to UTC today). */
  fromIso?: string;
}): Promise<number> {
  const fromIso = args.fromIso ?? todayIsoUtc();
  const { data: rows, error } = await supabaseAdmin
    .from('daily_state_logs')
    .select('id, date, state, notes')
    .eq('user_id', args.crewUserId)
    .eq('vessel_id', args.vesselId)
    .gte('date', fromIso)
    .eq('state', 'on-leave');

  if (error || !rows?.length) {
    if (error) {
      console.warn(
        '[onboard-leave] spurious leave lookup failed',
        error.message,
      );
    }
    return 0;
  }

  const ids: string[] = [];
  for (const row of rows) {
    if (!looksLikeSystemLeaveStamp(row.notes as string | null)) continue;
    const spurious = await isSpuriousOnboardToggleLeaveLog({
      crewUserId: args.crewUserId,
      vesselId: args.vesselId,
      dateIso: row.date as string,
      state: row.state as string,
      notes: row.notes as string | null,
    });
    if (spurious) ids.push(row.id as string);
  }

  if (ids.length === 0) return 0;

  const { error: delErr } = await supabaseAdmin
    .from('daily_state_logs')
    .delete()
    .in('id', ids);

  if (delErr) {
    console.warn('[onboard-leave] spurious leave clear failed', delErr.message);
    return 0;
  }
  return ids.length;
}

/**
 * Pure eligibility decision (testable). Prefer
 * `isCrewEligibleForAisSeaService` at call sites — it loads DB facts.
 */
export function crewAisSeaServiceEligibilityFromFacts(facts: {
  dailyState: string | null | undefined;
  /** Latest log before today. Used when today has no row yet. */
  previousDailyState?: string | null;
  forceOnLeaveFromTracker: boolean;
}): { eligible: boolean; reason: string | null; carryOnLeaveForward: boolean } {
  if (facts.dailyState === 'on-leave') {
    return {
      eligible: false,
      carryOnLeaveForward: false,
      reason:
        'Daily state is On Leave — AIS sea-service paused until back on board.',
    };
  }
  if (facts.forceOnLeaveFromTracker) {
    return {
      eligible: false,
      carryOnLeaveForward: true,
      reason:
        'Crew is on leave / off board — AIS sea-service paused until back on board.',
    };
  }
  const todayUnset = facts.dailyState == null || facts.dailyState === '';
  if (todayUnset && facts.previousDailyState === 'on-leave') {
    return {
      eligible: false,
      carryOnLeaveForward: true,
      reason:
        'Still on leave from the previous day — AIS sea-service stays paused until an onboard state is set.',
    };
  }
  return { eligible: true, reason: null, carryOnLeaveForward: false };
}

/**
 * Authoritative backend check: may vessel AIS contribute to THIS crew
 * member's sea-service for `dateIso`?
 *
 * Vessel-plan AIS polling is independent — this only gates crew samples /
 * AIS-generated daily_state_logs, and whether Premium crew can fund polling.
 * When the last crew-funded member goes on leave (no vessel plan), entitlement
 * drops `premium_crew` and polling pauses.
 *
 * Not eligible when:
 *   • today's daily_state_log is already on-leave (manual or tracker)
 *   • today has no log yet and the previous day is still on-leave
 *   • Onboard Tracker leave / active off-board override covers the date
 *
 * Eligibility is always derived from DB state — never from a client flag.
 */
export async function isCrewEligibleForAisSeaService(
  crewUserId: string,
  vesselId: string,
  dateIso: string = todayIsoUtc(),
): Promise<{ eligible: boolean; reason: string | null; carryOnLeaveForward: boolean }> {
  // Prefer the active vessel log, but also honour on-leave on any vessel for
  // this date so AIS cannot keep writing vessel state after a leave change.
  const [{ data: todayLog }, { data: anyLeaveToday }] = await Promise.all([
    supabaseAdmin
      .from('daily_state_logs')
      .select('state')
      .eq('user_id', crewUserId)
      .eq('vessel_id', vesselId)
      .eq('date', dateIso)
      .maybeSingle(),
    supabaseAdmin
      .from('daily_state_logs')
      .select('id')
      .eq('user_id', crewUserId)
      .eq('date', dateIso)
      .eq('state', 'on-leave')
      .limit(1)
      .maybeSingle(),
  ]);

  let todayState = (todayLog?.state as string | undefined) ?? null;
  if (!todayState && anyLeaveToday) {
    todayState = 'on-leave';
  }

  let previousDailyState: string | null = null;
  if (!todayState) {
    const { data: previousLog } = await supabaseAdmin
      .from('daily_state_logs')
      .select('state')
      .eq('user_id', crewUserId)
      .eq('vessel_id', vesselId)
      .lt('date', dateIso)
      .order('date', { ascending: false })
      .limit(1)
      .maybeSingle();
    previousDailyState = (previousLog?.state as string | undefined) ?? null;

    if (previousDailyState !== 'on-leave') {
      const { data: previousLeaveAny } = await supabaseAdmin
        .from('daily_state_logs')
        .select('state')
        .eq('user_id', crewUserId)
        .eq('state', 'on-leave')
        .lt('date', dateIso)
        .order('date', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (previousLeaveAny?.state === 'on-leave') {
        // Only carry forward if that leave day is the crew's latest log overall.
        const { data: latestAny } = await supabaseAdmin
          .from('daily_state_logs')
          .select('date, state')
          .eq('user_id', crewUserId)
          .lt('date', dateIso)
          .order('date', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (latestAny?.state === 'on-leave') {
          previousDailyState = 'on-leave';
        }
      }
    }
  }

  const forceOnLeaveFromTracker = await shouldForceOnLeaveFromOnboardTracker(
    crewUserId,
    vesselId,
    dateIso,
  );

  return crewAisSeaServiceEligibilityFromFacts({
    dailyState: todayState,
    previousDailyState,
    forceOnLeaveFromTracker,
  });
}

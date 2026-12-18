import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import {
  alignCrewAisDayToSharedVesselState,
  syncCrewStateFromAis,
} from '@/lib/ais/sync-crew-state-from-ais';
import { refreshVesselAisEntitlement } from '@/lib/ais/vessel-ais-entitlement';
import {
  forceEndCrewLeaveForAisResume,
  isCrewEligibleForAisSeaService,
} from '@/lib/crew-rotation/onboard-leave-side-effects';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

/**
 * POST /api/admin/ais-crew-resume
 *
 * Admin-only: force a crew member back onto AIS sea-service for a vessel.
 * Ends covering leave, clears on-leave from today forward, marks onboard,
 * re-enables live tracking, aligns today's state to the shared vessel AIS
 * day other crew are on, then runs a normal crew sync.
 *
 * Body: { userId, vesselId, reEnableTracking?: boolean }
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  try {
    const body = await req.json().catch(() => ({}));
    const userId = typeof body.userId === 'string' ? body.userId : '';
    const vesselId = typeof body.vesselId === 'string' ? body.vesselId : '';
    const reEnableTracking = body.reEnableTracking !== false;

    if (!userId || !vesselId) {
      return NextResponse.json(
        { error: 'Missing userId or vesselId' },
        { status: 400 },
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);

    const { data: assignment, error: asgErr } = await supabaseAdmin
      .from('vessel_assignments')
      .select('id, onboard, onboard_override_until, end_date')
      .eq('user_id', userId)
      .eq('vessel_id', vesselId)
      .or(`end_date.is.null,end_date.gte.${todayIso}`)
      .order('start_date', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (asgErr) {
      return NextResponse.json(
        { error: 'Assignment lookup failed', details: asgErr.message },
        { status: 500 },
      );
    }
    if (!assignment) {
      return NextResponse.json(
        { error: 'No active assignment for this crew on the vessel' },
        { status: 404 },
      );
    }

    const { error: updateErr } = await supabaseAdmin
      .from('vessel_assignments')
      .update({
        onboard: true,
        onboard_override_until: null,
      })
      .eq('id', assignment.id);

    if (updateErr) {
      return NextResponse.json(
        { error: 'Failed to mark onboard', details: updateErr.message },
        { status: 500 },
      );
    }

    const leaveForce = await forceEndCrewLeaveForAisResume({
      crewUserId: userId,
      vesselId,
      asOfIso: todayIso,
    });

    let trackingEnabled = false;
    let trackingAlreadyOn = false;
    if (reEnableTracking) {
      const { data: userRow, error: userErr } = await supabaseAdmin
        .from('users')
        .select('ais_live_tracking_enabled')
        .eq('id', userId)
        .maybeSingle();

      if (!userErr && userRow) {
        if (userRow.ais_live_tracking_enabled === true) {
          trackingAlreadyOn = true;
        } else {
          const { error: trackErr } = await supabaseAdmin
            .from('users')
            .update({ ais_live_tracking_enabled: true })
            .eq('id', userId);
          if (!trackErr) trackingEnabled = true;
        }
      }
    }

    const entitlement = await refreshVesselAisEntitlement(vesselId);

    // Align first so a leftover leave check / thin sync cannot 409 the admin
    // or re-stamp on-leave before the shared vessel day is written.
    const aligned = await alignCrewAisDayToSharedVesselState({
      userId,
      vesselId,
      logDate: todayIso,
    });

    let sync: Awaited<ReturnType<typeof syncCrewStateFromAis>> | null = null;
    const { data: vessel } = await supabaseAdmin
      .from('vessels')
      .select('id, mmsi, imo')
      .eq('id', vesselId)
      .maybeSingle();

    // Only run live sync once today is no longer on-leave (align wrote the
    // shared vessel state). Otherwise sync's leave gate can re-pause them.
    const eligibility = await isCrewEligibleForAisSeaService(
      userId,
      vesselId,
      todayIso,
    );

    if (
      eligibility.eligible &&
      vessel &&
      (vessel.mmsi || vessel.imo)
    ) {
      try {
        sync = await syncCrewStateFromAis({
          userId,
          vesselId,
          mmsi: (vessel.mmsi as string) || null,
          imo: (vessel.imo as string) || null,
        });
      } catch (err) {
        console.warn('[admin/ais-crew-resume] crew sync failed', userId, err);
      }

      // Re-assert shared vessel day after sync (sync may have only one sample).
      if (aligned.ok && aligned.state) {
        await alignCrewAisDayToSharedVesselState({
          userId,
          vesselId,
          logDate: todayIso,
        });
      }
    }

    const { data: todayLog } = await supabaseAdmin
      .from('daily_state_logs')
      .select('state, notes')
      .eq('user_id', userId)
      .eq('vessel_id', vesselId)
      .eq('date', todayIso)
      .maybeSingle();

    return NextResponse.json({
      ok: true,
      userId,
      vesselId,
      assignmentId: assignment.id,
      leaveForce,
      trackingEnabled,
      trackingAlreadyOn,
      eligibility,
      aligned,
      todayState:
        (todayLog?.state as string | null) ??
        aligned.state ??
        sync?.aggregatedState ??
        null,
      entitlement: {
        shouldTrack: entitlement.shouldTrack,
        repaired: entitlement.repaired,
        sources: entitlement.sources,
      },
      sync: sync
        ? {
            ok: sync.ok,
            skipped: sync.skipped ?? false,
            reason: sync.reason ?? null,
            logDate: sync.logDate ?? null,
            aggregatedState: sync.aggregatedState ?? null,
          }
        : null,
      actorId: auth.userId,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[admin/ais-crew-resume]', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

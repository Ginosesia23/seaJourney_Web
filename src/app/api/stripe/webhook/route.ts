// src/app/api/stripe/webhook/route.ts
import { NextRequest, NextResponse } from "next/server";
import type StripeType from "stripe";
import { stripe } from "@/lib/stripe";
import { Resend } from "resend";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendSubscriptionEmail as sendSubscriptionEmailUtil, formatTierName } from "@/lib/subscription-emails";
import { EMAIL_PRIMARY_BLUE } from "@/lib/email-colors";
import {
  extractTierFromSubscription,
  mapStripeSubscriptionStatusToDb,
  normalizeTier,
} from "@/lib/stripe-subscription-helpers";
import {
  reconcileCrewPersonalPlansForManager,
  shouldSkipStripeTierSyncWhilePaused,
} from "@/lib/crew-personal-plan-on-vessel";
import {
  accrueCommissionFromInvoice,
  clawbackCommissionForInvoice,
} from "@/lib/ambassador/commission";

import { syncVesselSeatQuantityForManager } from '@/lib/vessel-seats';
import { seatTierForVesselTier } from '@/lib/vessel-plans';

export const runtime = "nodejs";

const resend = new Resend(process.env.RESEND_API_KEY!);

const SITE_URL = process.env.SITE_URL || "https://www.seajourney.co.uk";
const BILLING_FROM =
  process.env.BILLING_FROM_EMAIL || "SeaJourney <team@seajourney.co.uk>";

/** --------------------------
 * Email idempotency helpers
 * -------------------------- */
async function emailAlreadySent(stripeEventId: string) {
  const { data, error } = await supabaseAdmin
    .from("webhook_email_logs")
    .select("stripe_event_id")
    .eq("stripe_event_id", stripeEventId)
    .maybeSingle();

  if (error) console.warn("[EMAIL] webhook_email_logs lookup error:", error);
  return !!data;
}

async function markEmailSent(args: {
  stripe_event_id: string;
  email_type: string;
  user_id?: string | null;
  to_email?: string | null;
}) {
  const { error } = await supabaseAdmin.from("webhook_email_logs").insert({
    stripe_event_id: args.stripe_event_id,
    email_type: args.email_type,
    user_id: args.user_id ?? null,
    to_email: args.to_email ?? null,
  });

  if (error)
    console.warn("[EMAIL] Failed to insert webhook_email_logs row:", error);
}

/** --------------------------
 * Subscription → DB sync helpers
 * -------------------------- */

/**
 * Ensures that vessel accounts have their active_vessel_id set to the vessel they manage.
 * This is called after subscription updates to ensure vessel accounts are properly connected.
 */
async function ensureVesselActiveVesselId(userId: string | null) {
  if (!userId) return;

  try {
    // Get user profile to check role and active_vessel_id
    const { data: user, error: userError } = await supabaseAdmin
      .from('users')
      .select('id, role, active_vessel_id')
      .eq('id', userId)
      .maybeSingle();

    if (userError || !user) {
      console.warn('[ENSURE VESSEL ACTIVE] User not found:', userId);
      return;
    }

    // Only process vessel accounts
    if (user.role !== 'vessel') {
      return;
    }

    // If already has active_vessel_id, no action needed
    if (user.active_vessel_id) {
      return;
    }

    // Find the vessel where this user is the manager
    const { data: vessel, error: vesselError } = await supabaseAdmin
      .from('vessels')
      .select('id, name')
      .eq('vessel_manager_id', userId)
      .limit(1)
      .maybeSingle();

    if (vesselError) {
      console.error('[ENSURE VESSEL ACTIVE] Error finding vessel:', vesselError);
      return;
    }

    if (!vessel) {
      console.warn('[ENSURE VESSEL ACTIVE] No vessel found for vessel account user:', userId);
      return;
    }

    // Set active_vessel_id to the vessel they manage
    const { error: updateError } = await supabaseAdmin
      .from('users')
      .update({ active_vessel_id: vessel.id })
      .eq('id', userId);

    if (updateError) {
      console.error('[ENSURE VESSEL ACTIVE] Error setting active_vessel_id:', updateError);
    } else {
      console.log('[ENSURE VESSEL ACTIVE] ✅ Set active_vessel_id to vessel:', vessel.id, vessel.name);
    }
  } catch (error: any) {
    console.error('[ENSURE VESSEL ACTIVE] Unexpected error:', error);
  }
}
async function lookupUserIdByCustomer(customerId: string) {
  const { data, error } = await supabaseAdmin
    .from("users")
    .select("id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();

  if (error) {
    console.error(
      "[STRIPE WEBHOOK] Error looking up user by stripe_customer_id:",
      error,
    );
    return null;
  }
  return data?.id ?? null;
}

/**
 * Send subscription email with idempotency checking (for webhook events)
 */
async function sendSubscriptionEmail(args: {
  eventId: string;
  emailType: string;
  toEmail: string;
  userId: string | null;
  tier: string;
  previousTier?: string | null;
  eventType: "created" | "updated" | "deleted" | "upgraded" | "downgraded" | "resumed";
  effectiveDate?: string | null;
}) {
  // Check if email already sent (idempotency)
  if (await emailAlreadySent(args.eventId)) {
    console.log(`[EMAIL] Skipping duplicate ${args.emailType} email:`, args.eventId);
    return;
  }

  console.log(`[EMAIL] Attempting to send ${args.emailType} email:`, {
    eventId: args.eventId,
    toEmail: args.toEmail,
    userId: args.userId,
    tier: args.tier,
    eventType: args.eventType,
  });

  try {
    // Use shared email utility
    const result = await sendSubscriptionEmailUtil({
      toEmail: args.toEmail,
      tier: args.tier,
      previousTier: args.previousTier,
      eventType: args.eventType,
      effectiveDate: args.effectiveDate,
    });

    if (result.success) {
      console.log(`[EMAIL] ✅ Successfully sent ${args.emailType} email to ${args.toEmail}`);
      await markEmailSent({
        stripe_event_id: args.eventId,
        email_type: args.emailType,
        user_id: args.userId,
        to_email: args.toEmail,
      });
    } else {
      console.error(`[EMAIL] ❌ Failed to send ${args.emailType} email:`, result.error);
    }
  } catch (error: any) {
    console.error(`[EMAIL] ❌ Exception sending ${args.emailType} email:`, error);
  }
}

/**
 * ✅ The main "Stripe → Supabase" sync function.
 * This is what makes the UI/features update after plan changes.
 * Returns before/after state for email notifications.
 */
async function syncUserFromSubscription(
  sub: StripeType.Subscription,
): Promise<{ before: any; after: any; userId: string | null; skippedDueToVesselPause?: boolean } | null> {
  const customerId = sub.customer as string;

  // Resolve user id (metadata preferred, fallback to DB lookup by customerId)
  let userId =
    ((sub.metadata as any)?.userId as string | undefined) || null;

  if (!userId && customerId) {
    userId = await lookupUserIdByCustomer(customerId);
  }

  if (!userId) {
    console.warn("[SYNC] No userId resolved. Skipping DB sync.", {
      subscriptionId: sub.id,
      customerId,
    });
    return null;
  }

  const tier = extractTierFromSubscription(sub);
  const appStatus = mapStripeSubscriptionStatusToDb(sub.status);

  const currentPeriodEndIso = sub.current_period_end
    ? new Date(sub.current_period_end * 1000).toISOString()
    : null;

  console.log("[SYNC] resolved:", {
    userId,
    customerId,
    subscriptionId: sub.id,
    stripeStatus: sub.status,
    appStatus,
    tier,
    cancel_at_period_end: !!sub.cancel_at_period_end,
    currentPeriodEndIso,
  });

  // Read before
  const { data: before, error: beforeErr } = await supabaseAdmin
    .from("users")
    .select(
      "id, email, subscription_tier, subscription_status, stripe_customer_id, stripe_subscription_id, cancel_at_period_end, current_period_end, updated_at, personal_plan_paused_at, personal_plan_paused_subscription_id, pending_subscription_tier, pending_change_effective_at",
    )
    .eq("id", userId)
    .maybeSingle();

  console.log("[SYNC] before:", { before, beforeErr });

  if (shouldSkipStripeTierSyncWhilePaused(before, sub.id)) {
    console.log(
      "[SYNC] Skipping Stripe tier write — personal plan is paused for a vessel assignment",
      { userId, subscriptionId: sub.id },
    );
    return { before, after: before, userId, skippedDueToVesselPause: true };
  }

  /**
   * Stale events: Stripe can deliver `customer.subscription.updated` / `deleted` for an *old*
   * subscription after checkout has already written a *new* `stripe_subscription_id`. Without
   * this guard, we would overwrite the row back to `canceled` / old tier — the usual cause of
   * "DB keeps reverting to canceled" after manual fixes. If the DB points at a subscription
   * that is still live in Stripe, ignore this event payload.
   */
  if (before?.stripe_subscription_id && sub.id !== before.stripe_subscription_id) {
    try {
      const current = await stripe.subscriptions.retrieve(before.stripe_subscription_id, {
        expand: ["items.data.price.product"],
      });
      const st = current.status;
      if (st === "active" || st === "trialing" || st === "past_due") {
        console.warn(
          "[SYNC] Skipping stale subscription webhook — DB already tracks a different current subscription",
          {
            eventSubscriptionId: sub.id,
            dbSubscriptionId: before.stripe_subscription_id,
            userId,
            currentStripeStatus: st,
          },
        );
        return { before, after: before, userId };
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.log(
        "[SYNC] Could not retrieve DB subscription id; applying event (may replace ended sub)",
        { dbSubscriptionId: before.stripe_subscription_id, message: msg },
      );
    }
  }

  const pendingTier = (before?.pending_subscription_tier as string | null) || null;
  const pendingApplied =
    !!pendingTier &&
    (tier === pendingTier || appStatus === "canceled" || appStatus === "inactive");
  const pendingClear = pendingApplied
    ? { pending_subscription_tier: null, pending_change_effective_at: null }
    : {};

  // Update by userId first
  const { data: updated, error: updateErr } = await supabaseAdmin
    .from("users")
    .update({
      subscription_tier: tier,
      subscription_status: appStatus,
      stripe_subscription_id: sub.id,
      stripe_customer_id: customerId,
      cancel_at_period_end: !!sub.cancel_at_period_end,
      current_period_end: currentPeriodEndIso,
      ...pendingClear,
    })
    .eq("id", userId)
    .select(
      "id, email, subscription_tier, subscription_status, stripe_customer_id, stripe_subscription_id, cancel_at_period_end, current_period_end, updated_at",
    );

  console.log("[SYNC] update-by-userId result:", { updated, updateErr });

  const after = updated && updated.length > 0 ? updated[0] : null;

  // If no rows updated, try matching by customerId as fallback
  if (!updateErr && (!updated || updated.length === 0)) {
    console.warn("[SYNC] No rows updated by userId. Trying stripe_customer_id...", {
      userId,
      customerId,
    });

    const { data: updated2, error: updateErr2 } = await supabaseAdmin
      .from("users")
      .update({
        subscription_tier: tier,
        subscription_status: appStatus,
        stripe_subscription_id: sub.id,
        stripe_customer_id: customerId,
        cancel_at_period_end: !!sub.cancel_at_period_end,
        current_period_end: currentPeriodEndIso,
        ...pendingClear,
      })
      .eq("stripe_customer_id", customerId)
      .select(
        "id, email, subscription_tier, subscription_status, stripe_customer_id, stripe_subscription_id, cancel_at_period_end, current_period_end, updated_at",
      );

    console.log("[SYNC] update-by-customerId result:", { updated2, updateErr2 });
    
    if (updated2 && updated2.length > 0) {
      const result = { before, after: updated2[0], userId };
      // Ensure vessel accounts have their active_vessel_id set
      await ensureVesselActiveVesselId(userId);
      return result;
    }
  }

  // Ensure vessel accounts have their active_vessel_id set
  await ensureVesselActiveVesselId(userId);

  // Recompute AIS provider polling for vessels this user funds.
  try {
    const { data: fullUser } = await supabaseAdmin
      .from("users")
      .select(
        "id, role, subscription_tier, subscription_status, cancel_at_period_end, current_period_end, ais_live_tracking_enabled",
      )
      .eq("id", userId)
      .maybeSingle();

    if (fullUser) {
      const { hasCrewAisLiveTrackingTier } = await import(
        "@/supabase/database/subscription-helpers"
      );
      if (
        fullUser.ais_live_tracking_enabled &&
        !hasCrewAisLiveTrackingTier(fullUser)
      ) {
        await supabaseAdmin
          .from("users")
          .update({ ais_live_tracking_enabled: false })
          .eq("id", userId);
      }
    }

    const { refreshVesselAisEntitlementForUser } = await import(
      "@/lib/ais/vessel-ais-entitlement"
    );
    await refreshVesselAisEntitlementForUser(userId);
  } catch (e) {
    console.warn("[SYNC] AIS entitlement refresh failed", userId, e);
  }

  return { before, after, userId };
}

/** -----------------------
 * Webhook handler
 * ----------------------- */
export async function POST(req: NextRequest) {
  const sig = req.headers.get("stripe-signature");
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!sig || !webhookSecret) {
    console.error(
      "[STRIPE WEBHOOK] Missing stripe-signature or STRIPE_WEBHOOK_SECRET",
      { hasSig: !!sig, hasSecret: !!webhookSecret },
    );
    return new NextResponse("Bad Request", { status: 400 });
  }

  const rawBody = await req.text();
  let event: StripeType.Event;

  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err: any) {
    console.error(
      "[STRIPE WEBHOOK] ❌ Signature verification failed:",
      err?.message,
    );
    return new NextResponse(`Webhook Error: ${err?.message}`, { status: 400 });
  }

  console.log("[STRIPE WEBHOOK] ✅ Event received:", event.type, "id:", event.id);

  try {
    // Monthly seats on annual plans must never replace the primary subscription.
    if (event.type.startsWith('customer.subscription.') &&
        (event.data.object as StripeType.Subscription).metadata?.vesselSeat === '1') {
      return new NextResponse('OK');
    }
    if (event.type === 'invoice.upcoming' || event.type === 'invoice.paid') {
      const invoice = event.data.object;
      const customer = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
      if (customer && invoice.billing_reason === 'subscription_cycle') {
        const {data: manager} = await supabaseAdmin.from('users')
          .select('id,active_vessel_id,subscription_tier')
          .eq('role','vessel').eq('stripe_customer_id',customer).maybeSingle();
        if (manager?.active_vessel_id && seatTierForVesselTier(manager.subscription_tier)) {
          const result = await syncVesselSeatQuantityForManager({
            managerUserId:manager.id, vesselId:manager.active_vessel_id, reason:event.type,
          });
          if (!result.ok) console.error('[seat-renewals]',result.error);
        }
      }
    }
    switch (event.type) {
      /**
       * Persist customer/subscription mapping ASAP
       * This enables invoice events + later subscription updates to map back to the user.
       */
      case "checkout.session.completed": {
        const session = event.data.object as StripeType.Checkout.Session;
        const metadata = session.metadata || {};

        if (session.mode === "setup" && metadata.vesselAnnual === "1") {
          const { completeVesselAnnualBilling } = await import("@/lib/vessel-annual-billing");
          await completeVesselAnnualBilling(session);
          break;
        }

        // ✅ IMPORTANT: fallback to client_reference_id
        const userId =
          (metadata.userId as string | undefined) ||
          (session.client_reference_id as string | null) ||
          null;

        const tier = normalizeTier((metadata.tier as string | undefined) || "premium");

        const subscriptionId = (session.subscription as string) || null;
        const customerId =
          typeof session.customer === "string"
            ? session.customer
            : (session.customer as StripeType.Customer | null)?.id || null;

        console.log("[STRIPE WEBHOOK] checkout.session.completed:", {
          userId,
          tier,
          subscriptionId,
          customerId,
          payment_status: session.payment_status,
        });

        if (!userId || !customerId) {
          console.warn(
            "[STRIPE WEBHOOK] Missing userId/customerId, cannot persist mapping.",
            { userId, customerId },
          );
          break;
        }

        const { data: existingCheckoutUser } = await supabaseAdmin
          .from("users")
          .select("personal_plan_paused_at")
          .eq("id", userId)
          .maybeSingle();
        if (existingCheckoutUser?.personal_plan_paused_at) {
          console.log(
            "[STRIPE WEBHOOK] checkout.session.completed skipped — personal plan paused for vessel",
            { userId, subscriptionId },
          );
          break;
        }

        const { data: updated, error } = await supabaseAdmin
          .from("users")
          .update({
            stripe_customer_id: customerId,
            stripe_subscription_id: subscriptionId,
            subscription_tier: tier,
            subscription_status: "active",
          })
          .eq("id", userId)
          .select("id, email, role, active_vessel_id, stripe_customer_id, stripe_subscription_id, subscription_tier");

        if (error) {
          console.error("[STRIPE WEBHOOK] Failed to store mapping:", error);
        } else {
          console.log("[STRIPE WEBHOOK] ✅ Stored mapping:", updated);
          
          // Ensure vessel accounts have their active_vessel_id set
          await ensureVesselActiveVesselId(userId);

          if (metadata.vesselId && seatTierForVesselTier(tier)) {
            await syncVesselSeatQuantityForManager({
              managerUserId:userId, vesselId:metadata.vesselId, reason:'checkout_completed',
            });
          }

          // Send "subscription created" welcome email for new subscribers (idempotency by subscription id so we don't duplicate with customer.subscription.created)
          const userRow = Array.isArray(updated) ? updated[0] : updated;
          const toEmail = userRow?.email;
          if (subscriptionId && toEmail) {
            const createdEmailEventId = `sub_created_evt_${subscriptionId}`;
            if (!(await emailAlreadySent(createdEmailEventId))) {
              await sendSubscriptionEmail({
                eventId: createdEmailEventId,
                emailType: "subscription.created",
                toEmail,
                userId,
                tier,
                eventType: "created",
              });
            }
          }
        }

        break;
      }

      /**
       * ✅ Key fix: subscription changes update your DB and send emails
       */
      case "customer.subscription.created": {
        const partial = event.data.object as StripeType.Subscription;

        // Re-fetch full subscription (expanded price/product so metadata is available)
        const full = await stripe.subscriptions.retrieve(partial.id, {
          expand: ["items.data.price.product"],
        });

        const syncResult = await syncUserFromSubscription(full as StripeType.Subscription);

        // Send welcome email for new subscription (use same idempotency key as checkout.session.completed so we only send once)
        const createdEmailEventId = `sub_created_evt_${partial.id}`;
        if (syncResult?.after?.email && !(await emailAlreadySent(createdEmailEventId))) {
          await sendSubscriptionEmail({
            eventId: createdEmailEventId,
            emailType: "subscription.created",
            toEmail: syncResult.after.email,
            userId: syncResult.userId,
            tier: syncResult.after.subscription_tier || "standard",
            eventType: "created",
          });
        }

        break;
      }

      case "customer.subscription.updated": {
        const partial = event.data.object as StripeType.Subscription;
        const customerId = partial.customer as string;

        // Get user info BEFORE syncing (in case subscription was previously canceled/deleted)
        let userEmail: string | null = null;
        let userTier: string | null = null;
        let userId: string | null = null;

        if (customerId) {
          const { data: userData } = await supabaseAdmin
            .from("users")
            .select("id, email, subscription_tier, subscription_status")
            .eq("stripe_customer_id", customerId)
            .maybeSingle();

          if (userData) {
            userId = userData.id;
            userEmail = userData.email || null;
            userTier = userData.subscription_tier || null;
          }
        }

        // Re-fetch full subscription (expanded price/product so metadata is available)
        const full = await stripe.subscriptions.retrieve(partial.id, {
          expand: ["items.data.price.product"],
        });

        const syncResult = await syncUserFromSubscription(full as StripeType.Subscription);

        if (full.status === "active" || full.status === "trialing" || full.status === "past_due") {
          const managerId = syncResult?.userId || userId;
          if (managerId) {
            void reconcileCrewPersonalPlansForManager(managerId).catch((err) =>
              console.error("[STRIPE WEBHOOK] Crew plan reconcile after vessel sub update failed", err),
            );
          }
        }

        if (syncResult?.skippedDueToVesselPause) {
          console.log("[STRIPE WEBHOOK] Skipping billing emails — personal plan paused for vessel");
          break;
        }

        // Use syncResult data if available, otherwise use what we fetched
        const beforeStatus = syncResult?.before?.subscription_status;
        const afterStatus = syncResult?.after?.subscription_status || mapStripeSubscriptionStatusToDb(full.status);
        const beforeTier = syncResult?.before?.subscription_tier || userTier;
        const afterTier = syncResult?.after?.subscription_tier || extractTierFromSubscription(full);
        const finalEmail = syncResult?.after?.email || userEmail;
        const finalUserId = syncResult?.userId || userId;

        // Detect if subscription is being canceled (status changed to canceled)
        const isCanceled = afterStatus === "canceled" && beforeStatus !== "canceled";
        
        // Detect if cancellation is scheduled (cancel_at_period_end is true)
        const isCancellationScheduled = full.cancel_at_period_end === true;
        
        // Detect if cancellation was just scheduled (cancel_at_period_end changed from false to true)
        const cancellationJustScheduled = 
          syncResult?.before?.cancel_at_period_end === false && 
          full.cancel_at_period_end === true;
        
        // Detect if subscription is being resumed (from canceled/inactive to active)
        // Check both database status and Stripe status
        const stripeStatus = full.status;
        const wasCanceledInDb = beforeStatus === "canceled" || beforeStatus === "inactive";
        const wasCanceledInStripe = stripeStatus === "canceled" || stripeStatus === "incomplete_expired";
        const isNowActiveInDb = afterStatus === "active";
        const isNowActiveInStripe = stripeStatus === "active" || stripeStatus === "trialing";
        
        // Also check if cancel_at_period_end changed from true to false (cancellation was canceled)
        const cancellationWasRemoved = syncResult?.before?.cancel_at_period_end === true && full.cancel_at_period_end === false;
        
        // Resumed if: was canceled and now active, OR cancellation was removed
        const isResumed = 
          ((wasCanceledInDb || wasCanceledInStripe) && (isNowActiveInDb || isNowActiveInStripe)) ||
          cancellationWasRemoved;

        console.log("[STRIPE WEBHOOK] Subscription updated:", {
          beforeStatus,
          afterStatus,
          stripeStatus: full.status,
          beforeTier,
          afterTier,
          isCanceled,
          isCancellationScheduled,
          cancellationJustScheduled,
          isResumed,
          wasCanceledInDb,
          wasCanceledInStripe,
          isNowActiveInDb,
          isNowActiveInStripe,
          cancellationWasRemoved,
          cancel_at_period_end: full.cancel_at_period_end,
          beforeCancelAtPeriodEnd: syncResult?.before?.cancel_at_period_end,
        });

        // Send email based on what changed - prioritize status changes over tier changes
        if (finalEmail) {
          // If canceled, send cancellation email (in case deleted event doesn't fire)
          if (isCanceled) {
            console.log("[STRIPE WEBHOOK] Subscription canceled, sending cancellation email");
            await sendSubscriptionEmail({
              eventId: event.id,
              emailType: "subscription.deleted",
              toEmail: finalEmail,
              userId: finalUserId,
              tier: beforeTier || afterTier || "standard",
              eventType: "deleted",
            });
          }
          // If cancellation was just scheduled, send cancellation email immediately
          else if (cancellationJustScheduled) {
            console.log("[STRIPE WEBHOOK] Cancellation scheduled, sending cancellation email");
            await sendSubscriptionEmail({
              eventId: event.id,
              emailType: "subscription.deleted",
              toEmail: finalEmail,
              userId: finalUserId,
              tier: beforeTier || afterTier || "standard",
              eventType: "deleted",
            });
          }
          // If cancellation is already scheduled, don't send tier change emails
          else if (isCancellationScheduled) {
            console.log("[STRIPE WEBHOOK] Cancellation already scheduled, skipping tier change email");
          }
          // If resumed, send resumed email (prioritize over tier changes)
          else if (isResumed) {
            console.log("[STRIPE WEBHOOK] Subscription resumed, sending resumed email");
            // Use beforeTier (the tier they had before cancellation) or afterTier
            const resumedTier = beforeTier || afterTier || "standard";
            await sendSubscriptionEmail({
              eventId: event.id,
              emailType: "subscription.resumed",
              toEmail: finalEmail,
              userId: finalUserId,
              tier: resumedTier,
              eventType: "resumed",
            });
          } 
          // Only check for tier changes if it's not a cancellation, scheduled cancellation, or resumption
          else if (syncResult?.before && !isCanceled && !isCancellationScheduled && !cancellationJustScheduled && !isResumed) {
            // Detect upgrade/downgrade by comparing tier names
            const tierOrder: Record<string, number> = {
              free: 0,
              standard: 1,
              premium: 2,
              pro: 3,
            };

            const beforeTierOrder = tierOrder[beforeTier?.toLowerCase() || "free"] || 0;
            const afterTierOrder = tierOrder[afterTier?.toLowerCase() || "free"] || 0;

            let eventType: "upgraded" | "downgraded" | "updated" = "updated";
            if (beforeTier !== afterTier) {
              if (afterTierOrder > beforeTierOrder) {
                eventType = "upgraded";
              } else if (afterTierOrder < beforeTierOrder) {
                eventType = "downgraded";
              }
            }

            // Check if this is a scheduled downgrade (but not a cancellation)
            const isScheduledDowngrade =
              full.cancel_at_period_end && eventType === "downgraded";

            await sendSubscriptionEmail({
              eventId: event.id,
              emailType: "subscription.updated",
              toEmail: finalEmail,
              userId: finalUserId,
              tier: afterTier || "standard",
              previousTier: beforeTier,
              eventType: isScheduledDowngrade ? "downgraded" : eventType,
              effectiveDate: isScheduledDowngrade
                ? syncResult.after.current_period_end
                : null,
            });
          }
        } else {
          console.warn("[STRIPE WEBHOOK] No email found for subscription update:", {
            customerId,
            subscriptionId: partial.id,
            userId: finalUserId,
          });
        }

        break;
      }

      case "customer.subscription.deleted": {
        const partial = event.data.object as StripeType.Subscription;
        const customerId = partial.customer as string;

        console.log("[STRIPE WEBHOOK] Processing deleted subscription:", {
          subscriptionId: partial.id,
          customerId,
        });

        // For deleted subscriptions, we need to get user info BEFORE syncing
        // because the subscription might not be retrievable from Stripe
        let userEmail: string | null = null;
        let userTier: string | null = null;
        let userId: string | null = null;

        // Try to get user info from database using customer ID
        let userData: {
          id: string;
          email: string | null;
          subscription_tier: string | null;
          stripe_subscription_id: string | null;
        } | null = null;

        if (customerId) {
          const { data: row, error: userError } = await supabaseAdmin
            .from("users")
            .select("id, email, subscription_tier, stripe_subscription_id")
            .eq("stripe_customer_id", customerId)
            .maybeSingle();

          if (userError) {
            console.error("[STRIPE WEBHOOK] Error fetching user by customer ID:", userError);
          }

          if (row) {
            userData = row;
            userId = row.id;
            userEmail = row.email || null;
            userTier = row.subscription_tier || null;
            console.log("[STRIPE WEBHOOK] Found user from database:", {
              userId,
              email: userEmail,
              tier: userTier,
            });
          } else {
            console.warn("[STRIPE WEBHOOK] No user found for customer ID:", customerId);
          }
        }

        const { data: pausedRow } = userId
          ? await supabaseAdmin
              .from("users")
              .select(
                "personal_plan_paused_at, personal_plan_paused_subscription_id",
              )
              .eq("id", userId)
              .maybeSingle()
          : { data: null };

        if (
          pausedRow?.personal_plan_paused_at &&
          pausedRow.personal_plan_paused_subscription_id === partial.id
        ) {
          await supabaseAdmin
            .from("users")
            .update({
              personal_plan_paused_subscription_id: null,
            })
            .eq("id", userId);
          console.log(
            "[STRIPE WEBHOOK] Paused personal subscription deleted in Stripe; keeping crew_limited until assignment ends",
            { userId, subscriptionId: partial.id },
          );
          break;
        }

        // Try to retrieve subscription (might fail if already deleted)
        let syncResult: { before: any; after: any; userId: string | null } | null = null;
        try {
          const full = await stripe.subscriptions.retrieve(partial.id, {
            expand: ["items.data.price.product"],
          });
          syncResult = await syncUserFromSubscription(full as StripeType.Subscription);
          console.log("[STRIPE WEBHOOK] Successfully synced deleted subscription:", {
            userId: syncResult?.userId,
            email: syncResult?.after?.email,
            tier: syncResult?.after?.subscription_tier,
          });
        } catch (retrieveError: any) {
          console.warn("[STRIPE WEBHOOK] Could not retrieve deleted subscription:", retrieveError?.message);
          // Only force-canceled if this deletion matches the subscription we still store (avoid
          // clobbering a newer sub when an old sub's delete event arrives late).
          if (
            userId &&
            userData?.stripe_subscription_id &&
            userData.stripe_subscription_id === partial.id
          ) {
            const { error: updateError } = await supabaseAdmin
              .from("users")
              .update({
                subscription_status: "canceled",
                subscription_tier: userTier || "standard",
              })
              .eq("id", userId);

            if (updateError) {
              console.error("[STRIPE WEBHOOK] Failed to update user status:", updateError);
            } else {
              console.log("[STRIPE WEBHOOK] Updated user status to canceled (deleted sub matched DB id)");
            }
          } else if (userId) {
            console.warn(
              "[STRIPE WEBHOOK] Skipping forced cancel — deleted subscription id does not match users.stripe_subscription_id (likely stale delete after resubscribe)",
              { deletedId: partial.id, dbSubId: userData?.stripe_subscription_id },
            );
          }
        }

        // Use syncResult data if available, otherwise use what we fetched
        const finalEmail = syncResult?.after?.email || userEmail;
        const finalTier = syncResult?.after?.subscription_tier || userTier || "standard";
        const finalUserId = syncResult?.userId || userId;

        console.log("[STRIPE WEBHOOK] Deleted subscription details:", {
          customerId,
          subscriptionId: partial.id,
          userId: finalUserId,
          email: finalEmail,
          tier: finalTier,
          userEmailFromDb: userEmail,
          syncResultEmail: syncResult?.after?.email,
        });

        // Send cancellation email
        if (finalEmail) {
          console.log("[STRIPE WEBHOOK] Sending cancellation email to:", finalEmail);
          await sendSubscriptionEmail({
            eventId: event.id,
            emailType: "subscription.deleted",
            toEmail: finalEmail,
            userId: finalUserId,
            tier: finalTier,
            eventType: "deleted",
          });
        } else {
          console.error("[STRIPE WEBHOOK] ❌ No email found for deleted subscription - cannot send email:", {
            customerId,
            subscriptionId: partial.id,
            userId: finalUserId,
            userEmailFromDb: userEmail,
            syncResultEmail: syncResult?.after?.email,
            syncResultUserId: syncResult?.userId,
          });
        }

        break;
      }

      /**
       * invoice.paid → ambassador commission accrual + optional email (idempotent)
       */
      case "invoice.paid": {
        const invoice = event.data.object as StripeType.Invoice;
        const customerId = invoice.customer as string;
        const amountPaid = typeof invoice.amount_paid === "number" ? invoice.amount_paid : 0;

        let userRow: {
          id: string;
          email: string | null;
          subscription_tier: string | null;
          role: string | null;
        } | null = null;

        if (customerId) {
          const { data, error: userErr } = await supabaseAdmin
            .from("users")
            .select("id, email, subscription_tier, role")
            .eq("stripe_customer_id", customerId)
            .maybeSingle();
          if (userErr) console.error("[EMAIL] DB lookup error:", userErr);
          userRow = data;
        }

        // Ambassador commission (idempotent on stripe invoice id; independent of email log)
        if (userRow?.id && amountPaid > 0 && invoice.id) {
          const paidAt = invoice.status_transitions?.paid_at
            ? new Date(invoice.status_transitions.paid_at * 1000)
            : new Date();
          const paymentIntent =
            typeof invoice.payment_intent === "string"
              ? invoice.payment_intent
              : invoice.payment_intent &&
                  typeof invoice.payment_intent === "object" &&
                  "id" in invoice.payment_intent
                ? String((invoice.payment_intent as { id: string }).id)
                : null;

          try {
            const accrual = await accrueCommissionFromInvoice({
              userId: userRow.id,
              stripeInvoiceId: invoice.id,
              stripePaymentIntentId: paymentIntent,
              amountPaidMajor: amountPaid / 100,
              invoicePaidAt: paidAt,
              currency: invoice.currency || "gbp",
            });
            console.log("[AMBASSADOR] invoice.paid accrual:", accrual);
          } catch (ambErr) {
            console.error("[AMBASSADOR] invoice.paid accrual failed:", ambErr);
          }

          // Vessel AIS history unlocks only after a successful paid invoice (amount > 0).
          if (String(userRow.role || "").toLowerCase() === "vessel") {
            try {
              const { markVesselFirstSuccessfulPayment } = await import(
                "@/lib/vessel-trial"
              );
              await markVesselFirstSuccessfulPayment({
                managerUserId: userRow.id,
                paidAt,
              });
            } catch (vErr) {
              console.error("[VESSEL] history unlock on invoice.paid failed:", vErr);
            }
          }
        }

        if (await emailAlreadySent(event.id)) {
          console.log("[EMAIL] Skipping duplicate invoice.paid email:", event.id);
          break;
        }

        if (!customerId) {
          console.warn("[EMAIL] invoice.paid missing customer id");
          await markEmailSent({ stripe_event_id: event.id, email_type: "invoice.paid" });
          break;
        }

        if (!userRow?.email) {
          console.warn("[EMAIL] No user/email found for customer:", customerId);
          await markEmailSent({
            stripe_event_id: event.id,
            email_type: "invoice.paid",
            user_id: userRow?.id ?? null,
            to_email: null,
          });
          break;
        }

        const tier = userRow.subscription_tier || "your plan";

        try {
          const result = await resend.emails.send({
            from: BILLING_FROM,
            to: [userRow.email],
            subject: "Your SeaJourney subscription is active ✅",
            html: `
              <div style="font-family: Arial, sans-serif; line-height: 1.5;">
                <h2>Subscription active</h2>
                <p>Your <b>${tier}</b> subscription is now active.</p>
                <p><a href="${SITE_URL}/dashboard" style="display:inline-block;padding:12px 24px;background:${EMAIL_PRIMARY_BLUE};color:#fff;text-decoration:none;border-radius:8px;">Go to your dashboard</a></p>
                <p style="color:#777; font-size: 12px;">
                  If you didn’t make this purchase, please contact support.
                </p>
              </div>
            `,
          });

          console.log("[EMAIL] ✅ Resend result:", result);

          await markEmailSent({
            stripe_event_id: event.id,
            email_type: "invoice.paid",
            user_id: userRow.id,
            to_email: userRow.email,
          });
        } catch (err) {
          console.error("[EMAIL] ❌ Resend send failed:", err);
          // If it failed, we do NOT mark as sent so Stripe retry can re-attempt
        }

        break;
      }

      case "charge.refunded": {
        const charge = event.data.object as StripeType.Charge;
        const invoiceId =
          typeof charge.invoice === "string"
            ? charge.invoice
            : charge.invoice && typeof charge.invoice === "object" && "id" in charge.invoice
              ? String((charge.invoice as { id: string }).id)
              : null;

        if (invoiceId) {
          try {
            const result = await clawbackCommissionForInvoice(invoiceId);
            console.log("[AMBASSADOR] charge.refunded clawback:", result);
          } catch (ambErr) {
            console.error("[AMBASSADOR] charge.refunded clawback failed:", ambErr);
          }
        } else {
          console.warn("[AMBASSADOR] charge.refunded missing invoice id", charge.id);
        }

        // Re-block vessel AIS history if the manager no longer has a live paid sub.
        const customerId =
          typeof charge.customer === "string"
            ? charge.customer
            : charge.customer && typeof charge.customer === "object" && "id" in charge.customer
              ? String((charge.customer as { id: string }).id)
              : null;
        if (customerId) {
          try {
            const { data: vesselUser } = await supabaseAdmin
              .from("users")
              .select("id, role")
              .eq("stripe_customer_id", customerId)
              .maybeSingle();
            if (vesselUser && String(vesselUser.role || "").toLowerCase() === "vessel") {
              const { reblockVesselHistoryIfNoPaidInvoice } = await import(
                "@/lib/vessel-trial"
              );
              await reblockVesselHistoryIfNoPaidInvoice({
                managerUserId: vesselUser.id as string,
              });
            }
          } catch (vErr) {
            console.error("[VESSEL] history reblock on refund failed:", vErr);
          }
        }
        break;
      }

      default:
        console.log("[STRIPE WEBHOOK] Ignoring event type:", event.type);
    }

    return new NextResponse("OK", { status: 200 });
  } catch (err: any) {
    console.error("[STRIPE WEBHOOK] ❌ Handler error:", err);
    // Return 200 to avoid retry storms while debugging
    return new NextResponse("OK", { status: 200 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';

import { requireAdmin } from '@/lib/applications/auth';
import {
  buildPlanChangeNotice,
  getPlanChangeNoticePlan,
  PLAN_CHANGE_NOTICE_PLANS,
  type PlanChangeNoticeKey,
  type PlanChangeNoticeTiming,
} from '@/lib/email/plan-change-notice';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const FROM_EMAIL =
  process.env.BILLING_FROM_EMAIL || 'SeaJourney <team@seajourney.co.uk>';

type PlanChangeBody = {
  userId?: string;
  fromKey?: string;
  toKey?: string;
  timing?: PlanChangeNoticeTiming;
  effectiveDate?: string | null;
  extraNote?: string | null;
  preview?: boolean;
};

function parseDraft(body: PlanChangeBody) {
  const fromKey = (body.fromKey || '').trim() as PlanChangeNoticeKey;
  const toKey = (body.toKey || '').trim() as PlanChangeNoticeKey;
  if (!getPlanChangeNoticePlan(fromKey) || !getPlanChangeNoticePlan(toKey)) {
    throw new Error('Choose a valid previous plan and new plan');
  }
  return {
    fromKey,
    toKey,
    timing: body.timing === 'next_billing' ? 'next_billing' : 'already_applied',
    effectiveDate: body.effectiveDate || null,
    extraNote: body.extraNote || null,
  } as const;
}

/**
 * GET /api/admin/email/plan-change
 * Plan options for the admin notice composer.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;
  return NextResponse.json({
    plans: PLAN_CHANGE_NOTICE_PLANS.map((plan) => ({
      key: plan.key,
      label: plan.label,
      group: plan.group,
      monthlyGbp: plan.monthlyGbp,
    })),
  });
}

/**
 * POST /api/admin/email/plan-change
 * Preview or send a plan-change notice to one user.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = (await req.json().catch(() => ({}))) as PlanChangeBody;
  const userId = (body.userId || '').trim();
  if (!userId) {
    return NextResponse.json({ error: 'Choose a user' }, { status: 400 });
  }

  try {
    const draft = parseDraft(body);
    const { data: user, error } = await supabaseAdmin
      .from('users')
      .select('id, email, first_name, last_name, role, subscription_tier')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    if (!user.email) {
      return NextResponse.json({ error: 'That user has no email address' }, { status: 400 });
    }

    const notice = buildPlanChangeNotice({
      ...draft,
      firstName: user.first_name,
    });

    if (body.preview) {
      return NextResponse.json({
        preview: true,
        subject: notice.subject,
        html: notice.html,
        toEmail: user.email,
        currentTier: user.subscription_tier,
      });
    }

    if (!process.env.RESEND_API_KEY) {
      return NextResponse.json(
        { error: 'Email is not configured (RESEND_API_KEY missing)' },
        { status: 503 },
      );
    }

    const resend = new Resend(process.env.RESEND_API_KEY);
    const result = await resend.emails.send({
      from: FROM_EMAIL,
      to: [user.email],
      subject: notice.subject,
      html: notice.html,
    });
    if (result.error) {
      return NextResponse.json(
        { error: result.error.message || 'Send failed' },
        { status: 500 },
      );
    }

    const { error: logError } = await supabaseAdmin.from('admin_email_sends').insert({
      sent_by: auth.userId,
      audience: 'selected',
      subject: notice.subject,
      body_preview: `${draft.fromKey} → ${draft.toKey}`.slice(0, 500),
      recipient_count: 1,
      sent_count: 1,
      skipped_opt_out: 0,
      skipped_no_email: 0,
      failed_count: 0,
    });
    if (logError) {
      console.warn('[admin/email/plan-change] audit log failed', logError.message);
    }

    return NextResponse.json({
      preview: false,
      sent: true,
      subject: notice.subject,
      toEmail: user.email,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not build the plan change email' },
      { status: 400 },
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import {
  isAdminEmailConfigured,
  sendAdminBroadcastEmail,
  type AdminEmailDesign,
} from '@/lib/email/admin-broadcast';
import {
  resolveAdminEmailRecipients,
  type AdminEmailAudience,
} from '@/lib/email/resolve-admin-recipients';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const AUDIENCES: AdminEmailAudience[] = [
  'all',
  'crew',
  'captain',
  'vessel',
  'selected',
];

const MAX_RECIPIENTS_PER_SEND = 2000;

type SendBody = {
  audience?: string;
  userIds?: string[];
  /** Explicitly removed from a bulk audience before send. */
  excludeUserIds?: string[];
  subject?: string;
  /** Design mode body text */
  body?: string;
  /** Code mode: full HTML */
  html?: string;
  /** 'design' | 'code' — default design */
  mode?: 'design' | 'code';
  excludeTesting?: boolean;
  dryRun?: boolean;
  design?: Partial<AdminEmailDesign>;
};

/**
 * POST /api/admin/email/send
 * Admin announcement email. Skips users with email_product_updates = false.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  if (!isAdminEmailConfigured()) {
    return NextResponse.json(
      { error: 'Email is not configured (RESEND_API_KEY missing)' },
      { status: 503 },
    );
  }

  let body: SendBody;
  try {
    body = (await req.json()) as SendBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const audienceRaw = (body.audience || '').toLowerCase();
  if (!AUDIENCES.includes(audienceRaw as AdminEmailAudience)) {
    return NextResponse.json({ error: 'Invalid audience' }, { status: 400 });
  }
  const audience = audienceRaw as AdminEmailAudience;
  const mode = body.mode === 'code' ? 'code' : 'design';

  const subject = (body.subject || '').trim();
  if (!subject || subject.length > 200) {
    return NextResponse.json(
      { error: 'Subject is required (max 200 characters)' },
      { status: 400 },
    );
  }

  const textBody = (body.body || '').trim();
  const customHtml = (body.html || '').trim();

  if (mode === 'code') {
    if (!customHtml || customHtml.length > 200_000) {
      return NextResponse.json(
        { error: 'HTML is required in code mode (max 200,000 characters)' },
        { status: 400 },
      );
    }
  } else if (!textBody || textBody.length > 20_000) {
    return NextResponse.json(
      { error: 'Body is required (max 20,000 characters)' },
      { status: 400 },
    );
  }

  if (audience === 'selected' && !(body.userIds && body.userIds.length > 0)) {
    return NextResponse.json(
      { error: 'Select at least one user' },
      { status: 400 },
    );
  }

  const design: Partial<AdminEmailDesign> | undefined =
    mode === 'design'
      ? {
          subject,
          bodyText: textBody,
          headline: (body.design?.headline || '').trim() || undefined,
          preheader: (body.design?.preheader || '').trim() || undefined,
          tagline: (body.design?.tagline || '').trim() || undefined,
          showLogo: body.design?.showLogo,
          showAccentBar: body.design?.showAccentBar,
          showCta: body.design?.showCta,
          ctaLabel: (body.design?.ctaLabel || '').trim() || undefined,
          ctaHref: (body.design?.ctaHref || '').trim() || undefined,
          ctaStyle: body.design?.ctaStyle,
          showGreeting: body.design?.showGreeting,
          showFooter: body.design?.showFooter,
          footerNote: (body.design?.footerNote || '').trim() || undefined,
          colors: body.design?.colors,
        }
      : undefined;

  try {
    const resolved = await resolveAdminEmailRecipients({
      audience,
      userIds: body.userIds,
      respectPreferences: true,
      excludeTesting: body.excludeTesting !== false,
    });

    const excluded = new Set(
      (body.excludeUserIds || []).map((id) => String(id).trim()).filter(Boolean),
    );
    const recipients = excluded.size
      ? resolved.recipients.filter((r) => !excluded.has(r.id))
      : resolved.recipients;
    const skippedManual = resolved.recipients.length - recipients.length;

    if (recipients.length === 0) {
      return NextResponse.json({
        dryRun: Boolean(body.dryRun),
        willSend: 0,
        sent: 0,
        failed: 0,
        skippedOptOut: resolved.skippedOptOut,
        skippedNoEmail: resolved.skippedNoEmail,
        skippedManual,
        totalMatched: resolved.totalMatched,
        message: 'No eligible recipients',
      });
    }

    if (recipients.length > MAX_RECIPIENTS_PER_SEND) {
      return NextResponse.json(
        {
          error: `Too many recipients (${recipients.length}). Max ${MAX_RECIPIENTS_PER_SEND} per send — narrow the audience.`,
        },
        { status: 400 },
      );
    }

    if (body.dryRun) {
      return NextResponse.json({
        dryRun: true,
        willSend: recipients.length,
        sent: 0,
        failed: 0,
        skippedOptOut: resolved.skippedOptOut,
        skippedNoEmail: resolved.skippedNoEmail,
        skippedManual,
        totalMatched: resolved.totalMatched,
      });
    }

    let sent = 0;
    let failed = 0;
    const failures: Array<{ email: string; error: string }> = [];

    for (const recipient of recipients) {
      const result = await sendAdminBroadcastEmail({
        to: recipient.email,
        subject,
        bodyText: mode === 'design' ? textBody : undefined,
        firstName: mode === 'design' ? recipient.firstName : null,
        design,
        html: mode === 'code' ? customHtml : undefined,
      });
      if (result.success) {
        sent += 1;
      } else {
        failed += 1;
        if (failures.length < 10) {
          failures.push({
            email: recipient.email,
            error: result.error || 'Send failed',
          });
        }
      }
      if (recipients.length > 20) {
        await new Promise((r) => setTimeout(r, 40));
      }
    }

    const { error: logError } = await supabaseAdmin.from('admin_email_sends').insert({
      sent_by: auth.userId,
      audience,
      subject,
      body_preview: (mode === 'code' ? customHtml : textBody).slice(0, 500),
      recipient_count: recipients.length,
      sent_count: sent,
      skipped_opt_out: resolved.skippedOptOut,
      skipped_no_email: resolved.skippedNoEmail,
      failed_count: failed,
    });
    if (logError) {
      console.warn('[admin/email/send] audit log failed', logError.message);
    }

    return NextResponse.json({
      dryRun: false,
      willSend: recipients.length,
      sent,
      failed,
      skippedOptOut: resolved.skippedOptOut,
      skippedNoEmail: resolved.skippedNoEmail,
      skippedManual,
      totalMatched: resolved.totalMatched,
      failures: failures.length ? failures : undefined,
    });
  } catch (err) {
    console.error('[admin/email/send]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to send' },
      { status: 500 },
    );
  }
}

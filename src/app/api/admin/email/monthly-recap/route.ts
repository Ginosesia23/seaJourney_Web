import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';

import { requireAdmin } from '@/lib/applications/auth';
import {
  buildMonthlyRecapPreview,
  resolveRecapMonth,
  runMonthlyCrewRecaps,
} from '@/lib/email/monthly-crew-recap';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;
const FROM_EMAIL =
  process.env.BILLING_FROM_EMAIL || 'SeaJourney <team@seajourney.co.uk>';

type PreviewTarget = {
  type: 'user' | 'vessel';
  id: string;
  label: string;
  subtitle: string;
  role?: string | null;
};

/**
 * GET /api/admin/email/monthly-recap?q=...
 * Search users + vessels for recap preview targeting.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const q = (req.nextUrl.searchParams.get('q') || '').trim();
  if (q.length < 2) {
    return NextResponse.json({ targets: [] as PreviewTarget[] });
  }

  const pattern = `%${q}%`;
  const select = 'id, email, first_name, last_name, role';

  const [byEmail, byFirst, byLast, byVessel] = await Promise.all([
    supabaseAdmin.from('users').select(select).ilike('email', pattern).limit(15),
    supabaseAdmin
      .from('users')
      .select(select)
      .ilike('first_name', pattern)
      .limit(15),
    supabaseAdmin
      .from('users')
      .select(select)
      .ilike('last_name', pattern)
      .limit(15),
    supabaseAdmin
      .from('vessels')
      .select('id, name, vessel_manager_id')
      .ilike('name', pattern)
      .limit(15),
  ]);

  const err =
    byEmail.error || byFirst.error || byLast.error || byVessel.error;
  if (err) {
    return NextResponse.json(
      { error: err.message || 'Search failed' },
      { status: 500 },
    );
  }

  const userMap = new Map<
    string,
    {
      id: string;
      email: string | null;
      first_name: string | null;
      last_name: string | null;
      role: string | null;
    }
  >();
  for (const row of [
    ...(byEmail.data || []),
    ...(byFirst.data || []),
    ...(byLast.data || []),
  ]) {
    userMap.set(row.id as string, row as {
      id: string;
      email: string | null;
      first_name: string | null;
      last_name: string | null;
      role: string | null;
    });
  }

  const targets: PreviewTarget[] = [];

  for (const v of byVessel.data || []) {
    const name =
      typeof v.name === 'string' && v.name.trim() ? v.name.trim() : 'Vessel';
    targets.push({
      type: 'vessel',
      id: v.id as string,
      label: name,
      subtitle: 'Vessel · preview uses most-active crew',
      role: 'vessel',
    });
  }

  for (const u of userMap.values()) {
    const name =
      [u.first_name, u.last_name].filter(Boolean).join(' ').trim() ||
      u.email ||
      'User';
    targets.push({
      type: 'user',
      id: u.id,
      label: name,
      subtitle: u.email || u.role || 'User',
      role: u.role,
    });
  }

  targets.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'vessel' ? -1 : 1;
    return a.label.localeCompare(b.label);
  });

  return NextResponse.json({ targets: targets.slice(0, 30) });
}

/**
 * POST /api/admin/email/monthly-recap
 *
 * Modes:
 * - preview: { preview: true, month?, userId?, vesselId? }
 * - emailMe: { emailMe: true, month?, userId?, vesselId? }
 * - dry-run / send: { dryRun?, month?, limit?, userIds? }
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      preview?: boolean;
      emailMe?: boolean;
      dryRun?: boolean;
      month?: string;
      limit?: number;
      userId?: string;
      vesselId?: string;
      userIds?: string[];
    };

    if (body.preview || body.emailMe) {
      const userId =
        (typeof body.userId === 'string' && body.userId) ||
        (Array.isArray(body.userIds) && body.userIds[0]) ||
        null;
      const vesselId =
        typeof body.vesselId === 'string' && body.vesselId
          ? body.vesselId
          : null;

      const preview = await buildMonthlyRecapPreview({
        monthKey: body.month,
        userId,
        vesselId,
      });

      if (body.emailMe) {
        if (!resend) {
          return NextResponse.json(
            { error: 'Resend is not configured' },
            { status: 503 },
          );
        }
        const { data: adminUser } = await supabaseAdmin
          .from('users')
          .select('email, first_name')
          .eq('id', auth.userId)
          .maybeSingle();
        const to =
          typeof adminUser?.email === 'string' ? adminUser.email.trim() : '';
        if (!to || !to.includes('@')) {
          return NextResponse.json(
            { error: 'Your admin account has no email' },
            { status: 400 },
          );
        }

        const { error: sendError } = await resend.emails.send({
          from: FROM_EMAIL,
          to,
          subject: `[Preview] ${preview.subject}`,
          html: preview.html,
        });
        if (sendError) {
          return NextResponse.json(
            {
              error:
                typeof sendError === 'object' &&
                sendError &&
                'message' in sendError
                  ? String((sendError as { message?: string }).message)
                  : 'Failed to send preview',
            },
            { status: 502 },
          );
        }

        return NextResponse.json({
          emailedTo: to,
          subject: preview.subject,
          source: preview.source,
          label: preview.label,
          vesselName: preview.vesselName,
          monthKey: preview.stats.monthKey,
          monthLabel: preview.stats.monthLabel,
        });
      }

      return NextResponse.json({
        subject: preview.subject,
        html: preview.html,
        stats: preview.stats,
        firstName: preview.firstName,
        source: preview.source,
        label: preview.label,
        resolvedUserId: preview.resolvedUserId,
        vesselName: preview.vesselName,
        resolveNote: preview.resolveNote,
        monthKey: preview.stats.monthKey,
        monthLabel: preview.stats.monthLabel,
      });
    }

    const dryRun = body.dryRun !== false;
    const month = resolveRecapMonth(body.month);
    const limit =
      typeof body.limit === 'number' && body.limit > 0
        ? Math.min(body.limit, 500)
        : dryRun
          ? 100
          : 50;
    const userIds = Array.isArray(body.userIds)
      ? body.userIds.filter((id) => typeof id === 'string' && id.length > 0)
      : undefined;

    if (!dryRun && (!userIds || userIds.length === 0) && !body.limit) {
      return NextResponse.json(
        {
          error:
            'Live send requires userIds or an explicit limit (max 50 without userIds). Prefer dryRun first.',
        },
        { status: 400 },
      );
    }

    const results = await runMonthlyCrewRecaps({
      dryRun,
      monthKey: month.monthKey,
      limit: userIds?.length ? undefined : limit,
      userIds,
    });

    const count = (status: string) =>
      results.filter((r) => r.status === status).length;

    return NextResponse.json({
      dryRun,
      monthKey: month.monthKey,
      monthLabel: month.monthLabel,
      sent: count('sent'),
      dryRunCount: count('dry_run'),
      skippedNoActivity: count('skipped_no_activity'),
      skippedOptOut: count('skipped_opt_out'),
      skippedNoEmail: count('skipped_no_email'),
      skippedDuplicate: count('skipped_duplicate'),
      skippedTesting: count('skipped_testing'),
      failed: count('failed'),
      results: results.slice(0, 80),
    });
  } catch (err: unknown) {
    console.error('[admin/email/monthly-recap]', err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'Monthly recap preview failed',
      },
      { status: 500 },
    );
  }
}

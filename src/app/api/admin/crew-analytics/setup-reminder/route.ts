import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { sendSetupReminderEmail } from '@/lib/email/setup-reminder-email';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

/**
 * POST /api/admin/crew-analytics/setup-reminder
 *
 * Admin-only: email a crew/captain who has never signed in and invite
 * them to finish account setup.
 *
 * Body: { userId: string } | { userIds: string[] }
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  if (!process.env.RESEND_API_KEY) {
    return NextResponse.json(
      { error: 'Email is not configured (RESEND_API_KEY missing)' },
      { status: 503 },
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const singleId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const manyIds = Array.isArray(body.userIds)
      ? body.userIds
          .filter((id: unknown): id is string => typeof id === 'string')
          .map((id: string) => id.trim())
          .filter(Boolean)
      : [];
    const userIds = Array.from(new Set(singleId ? [singleId, ...manyIds] : manyIds));

    if (userIds.length === 0) {
      return NextResponse.json({ error: 'Missing userId' }, { status: 400 });
    }
    if (userIds.length > 50) {
      return NextResponse.json(
        { error: 'Send at most 50 reminders at once' },
        { status: 400 },
      );
    }

    const { data: users, error } = await supabaseAdmin
      .from('users')
      .select('id, email, first_name, role, last_sign_in_at, is_testing')
      .in('id', userIds);

    if (error) {
      return NextResponse.json(
        { error: 'User lookup failed', details: error.message },
        { status: 500 },
      );
    }

    const results: Array<{
      userId: string;
      email: string | null;
      ok: boolean;
      skipped?: string;
      error?: string;
    }> = [];

    for (const id of userIds) {
      const u = (users || []).find((row) => String(row.id) === id);
      if (!u) {
        results.push({ userId: id, email: null, ok: false, skipped: 'not_found' });
        continue;
      }
      const role = String(u.role || '').toLowerCase();
      if (role !== 'crew' && role !== 'captain') {
        results.push({
          userId: id,
          email: u.email ?? null,
          ok: false,
          skipped: 'not_crew',
        });
        continue;
      }
      if (u.is_testing === true) {
        results.push({
          userId: id,
          email: u.email ?? null,
          ok: false,
          skipped: 'testing_account',
        });
        continue;
      }
      if (u.last_sign_in_at) {
        results.push({
          userId: id,
          email: u.email ?? null,
          ok: false,
          skipped: 'already_signed_in',
        });
        continue;
      }
      const email = typeof u.email === 'string' ? u.email.trim() : '';
      if (!email) {
        results.push({
          userId: id,
          email: null,
          ok: false,
          skipped: 'no_email',
        });
        continue;
      }

      const sent = await sendSetupReminderEmail({
        to: email,
        firstName: (u.first_name as string) || null,
      });
      results.push({
        userId: id,
        email,
        ok: sent.success,
        error: sent.success
          ? undefined
          : sent.error instanceof Error
            ? sent.error.message
            : 'Send failed',
      });
    }

    const sentCount = results.filter((r) => r.ok).length;
    const skippedCount = results.filter((r) => !r.ok && r.skipped).length;
    const failedCount = results.filter((r) => !r.ok && !r.skipped).length;

    return NextResponse.json({
      ok: sentCount > 0 && failedCount === 0,
      sentCount,
      skippedCount,
      failedCount,
      results,
      actorId: auth.userId,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[admin/crew-analytics/setup-reminder]', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

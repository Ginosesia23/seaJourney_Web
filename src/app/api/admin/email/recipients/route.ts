import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import {
  resolveAdminEmailRecipients,
  type AdminEmailAudience,
} from '@/lib/email/resolve-admin-recipients';

const AUDIENCES: AdminEmailAudience[] = [
  'all',
  'crew',
  'captain',
  'vessel',
  'selected',
];

/**
 * GET /api/admin/email/recipients
 * Preview audience counts (and optional recipient list).
 *
 * Query: audience, userIds (comma-separated when audience=selected),
 * includeList=1 (or includeSample=1), excludeTesting=0|1
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const audienceRaw = (req.nextUrl.searchParams.get('audience') || 'all').toLowerCase();
  if (!AUDIENCES.includes(audienceRaw as AdminEmailAudience)) {
    return NextResponse.json({ error: 'Invalid audience' }, { status: 400 });
  }
  const audience = audienceRaw as AdminEmailAudience;

  const userIdsParam = req.nextUrl.searchParams.get('userIds');
  const userIds = userIdsParam
    ? userIdsParam.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  const excludeTesting =
    req.nextUrl.searchParams.get('excludeTesting') !== '0';
  const includeList =
    req.nextUrl.searchParams.get('includeList') === '1' ||
    req.nextUrl.searchParams.get('includeSample') === '1';

  try {
    const resolved = await resolveAdminEmailRecipients({
      audience,
      userIds,
      respectPreferences: true,
      excludeTesting,
    });

    const recipients = resolved.recipients
      .map((r) => ({
        id: r.id,
        email: r.email,
        name: [r.firstName, r.lastName].filter(Boolean).join(' ') || r.email,
        role: r.role,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json({
      audience,
      totalMatched: resolved.totalMatched,
      willSend: recipients.length,
      skippedOptOut: resolved.skippedOptOut,
      skippedNoEmail: resolved.skippedNoEmail,
      recipients: includeList ? recipients : undefined,
    });
  } catch (err) {
    console.error('[admin/email/recipients]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to resolve recipients' },
      { status: 500 },
    );
  }
}

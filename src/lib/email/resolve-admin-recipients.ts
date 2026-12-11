import { supabaseAdmin } from '@/lib/supabaseAdmin';
import type { AdminEmailAudience } from '@/lib/email/admin-email-types';

export type { AdminEmailAudience } from '@/lib/email/admin-email-types';

export type AdminEmailRecipient = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: string | null;
};

export type ResolveAdminRecipientsResult = {
  recipients: AdminEmailRecipient[];
  skippedOptOut: number;
  skippedNoEmail: number;
  totalMatched: number;
};

const ROLE_FILTER: Record<Exclude<AdminEmailAudience, 'all' | 'selected'>, string[]> = {
  crew: ['crew'],
  captain: ['captain'],
  vessel: ['vessel'],
};

/**
 * Resolve recipients for an admin announcement email.
 * Respects `email_product_updates` (missing pref row = opted in).
 */
export async function resolveAdminEmailRecipients(args: {
  audience: AdminEmailAudience;
  userIds?: string[];
  /** When false, include users who opted out (preview / forced). Default true. */
  respectPreferences?: boolean;
  excludeTesting?: boolean;
}): Promise<ResolveAdminRecipientsResult> {
  const respectPreferences = args.respectPreferences !== false;
  const excludeTesting = args.excludeTesting !== false;

  let query = supabaseAdmin
    .from('users')
    .select('id, email, first_name, last_name, role, is_testing');

  if (args.audience === 'selected') {
    const ids = [...new Set((args.userIds || []).filter(Boolean))];
    if (ids.length === 0) {
      return {
        recipients: [],
        skippedOptOut: 0,
        skippedNoEmail: 0,
        totalMatched: 0,
      };
    }
    query = query.in('id', ids);
  } else if (args.audience !== 'all') {
    query = query.in('role', ROLE_FILTER[args.audience]);
  }

  const { data: users, error } = await query;
  if (error) {
    throw new Error(error.message || 'Failed to load users');
  }

  let rows = users || [];
  if (excludeTesting) {
    rows = rows.filter((u) => u.is_testing !== true);
  }

  const totalMatched = rows.length;
  let skippedNoEmail = 0;
  const withEmail: Array<{
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    role: string | null;
  }> = [];

  for (const u of rows) {
    const email = typeof u.email === 'string' ? u.email.trim() : '';
    if (!email || !email.includes('@')) {
      skippedNoEmail += 1;
      continue;
    }
    withEmail.push({
      id: u.id as string,
      email,
      firstName: (u.first_name as string | null) ?? null,
      lastName: (u.last_name as string | null) ?? null,
      role: (u.role as string | null) ?? null,
    });
  }

  if (!respectPreferences || withEmail.length === 0) {
    return {
      recipients: withEmail,
      skippedOptOut: 0,
      skippedNoEmail,
      totalMatched,
    };
  }

  const ids = withEmail.map((u) => u.id);
  const optedOut = new Set<string>();

  // Prefs table may be large; page in chunks.
  const PAGE = 500;
  for (let i = 0; i < ids.length; i += PAGE) {
    const chunk = ids.slice(i, i + PAGE);
    const { data: prefs, error: prefsError } = await supabaseAdmin
      .from('app_user_notification_preferences')
      .select('user_id, email_product_updates')
      .in('user_id', chunk)
      .eq('email_product_updates', false);

    if (prefsError) {
      // Column missing until migration — treat as all opted in.
      if (
        prefsError.message?.includes('email_product_updates') ||
        prefsError.code === '42703'
      ) {
        return {
          recipients: withEmail,
          skippedOptOut: 0,
          skippedNoEmail,
          totalMatched,
        };
      }
      throw new Error(prefsError.message || 'Failed to load email preferences');
    }

    for (const p of prefs || []) {
      optedOut.add(p.user_id as string);
    }
  }

  const recipients = withEmail.filter((u) => !optedOut.has(u.id));
  return {
    recipients,
    skippedOptOut: optedOut.size,
    skippedNoEmail,
    totalMatched,
  };
}

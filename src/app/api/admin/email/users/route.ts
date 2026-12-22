import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/applications/auth';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

type UserRow = {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  role: string | null;
  subscription_tier: string | null;
};

/**
 * GET /api/admin/email/users?q=...
 * Lightweight user search for the admin email "selected" audience picker.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const q = (req.nextUrl.searchParams.get('q') || '').trim();
  if (q.length < 2) {
    return NextResponse.json({ users: [] });
  }

  const pattern = `%${q}%`;
  const select = 'id, email, first_name, last_name, role, subscription_tier';

  const [byEmail, byFirst, byLast] = await Promise.all([
    supabaseAdmin.from('users').select(select).ilike('email', pattern).limit(20),
    supabaseAdmin.from('users').select(select).ilike('first_name', pattern).limit(20),
    supabaseAdmin.from('users').select(select).ilike('last_name', pattern).limit(20),
  ]);

  const err = byEmail.error || byFirst.error || byLast.error;
  if (err) {
    return NextResponse.json(
      { error: err.message || 'Search failed' },
      { status: 500 },
    );
  }

  const map = new Map<string, UserRow>();
  for (const row of [
    ...((byEmail.data || []) as UserRow[]),
    ...((byFirst.data || []) as UserRow[]),
    ...((byLast.data || []) as UserRow[]),
  ]) {
    map.set(row.id, row);
  }

  const users = [...map.values()]
    .map((u) => ({
      id: u.id,
      email: u.email || '',
      name:
        [u.first_name, u.last_name].filter(Boolean).join(' ').trim() ||
        u.email ||
        'User',
      role: u.role,
      subscriptionTier: u.subscription_tier,
    }))
    .sort((a, b) => a.email.localeCompare(b.email))
    .slice(0, 30);

  return NextResponse.json({ users });
}

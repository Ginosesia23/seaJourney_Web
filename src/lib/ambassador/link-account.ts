import { supabaseAdmin } from '@/lib/supabaseAdmin';

/**
 * When an ambassador was created with manual email only, attach their SeaJourney
 * account once it exists (match on email). Safe to call on every signup.
 */
export async function linkAmbassadorAccountByEmail(opts: {
  userId: string;
  email: string;
}): Promise<{ linked: boolean; ambassadorId?: string; reason?: string }> {
  const email = (opts.email || '').trim().toLowerCase();
  if (!email || !opts.userId) {
    return { linked: false, reason: 'missing_email_or_user' };
  }

  // Already linked to this user?
  const { data: already } = await supabaseAdmin
    .from('ambassadors')
    .select('id')
    .eq('user_id', opts.userId)
    .maybeSingle();
  if (already?.id) {
    return { linked: false, ambassadorId: already.id as string, reason: 'already_linked' };
  }

  const { data: amb, error } = await supabaseAdmin
    .from('ambassadors')
    .select('id, user_id, email')
    .ilike('email', email)
    .maybeSingle();

  if (error) {
    if (/does not exist|42P01/i.test(error.message)) {
      return { linked: false, reason: 'table_missing' };
    }
    console.error('[ambassador] link by email lookup', error);
    return { linked: false, reason: 'lookup_failed' };
  }

  if (!amb) {
    return { linked: false, reason: 'no_ambassador_for_email' };
  }

  if (amb.user_id) {
    if (amb.user_id === opts.userId) {
      return { linked: false, ambassadorId: amb.id as string, reason: 'already_linked' };
    }
    return { linked: false, ambassadorId: amb.id as string, reason: 'linked_to_other_user' };
  }

  const { error: updErr } = await supabaseAdmin
    .from('ambassadors')
    .update({ user_id: opts.userId, updated_at: new Date().toISOString() })
    .eq('id', amb.id)
    .is('user_id', null);

  if (updErr) {
    console.error('[ambassador] link by email update', updErr);
    return { linked: false, reason: 'update_failed' };
  }

  return { linked: true, ambassadorId: amb.id as string };
}

export async function linkAmbassadorToUser(opts: {
  ambassadorId: string;
  userId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const { data: other } = await supabaseAdmin
    .from('ambassadors')
    .select('id')
    .eq('user_id', opts.userId)
    .neq('id', opts.ambassadorId)
    .maybeSingle();

  if (other?.id) {
    return { ok: false, error: 'That user is already linked to another ambassador' };
  }

  const { data: user, error: userErr } = await supabaseAdmin
    .from('users')
    .select('id, email')
    .eq('id', opts.userId)
    .maybeSingle();

  if (userErr || !user) {
    return { ok: false, error: 'User not found' };
  }

  const userEmail = ((user.email as string) || '').trim().toLowerCase();
  const updates: Record<string, unknown> = {
    user_id: opts.userId,
    updated_at: new Date().toISOString(),
  };
  if (userEmail) updates.email = userEmail;

  const { error } = await supabaseAdmin
    .from('ambassadors')
    .update(updates)
    .eq('id', opts.ambassadorId);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function unlinkAmbassadorUser(
  ambassadorId: string,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabaseAdmin
    .from('ambassadors')
    .update({ user_id: null, updated_at: new Date().toISOString() })
    .eq('id', ambassadorId);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
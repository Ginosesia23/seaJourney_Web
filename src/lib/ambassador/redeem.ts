import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { normalizePartnerCode, isValidPartnerCodeFormat } from '@/lib/partner-promo';
import type { AmbassadorCode, AmbassadorRedeemResult } from './types';

export function normalizeAmbassadorCode(raw: string | null | undefined): string {
  return normalizePartnerCode(raw);
}

export function isValidAmbassadorCodeFormat(code: string): boolean {
  return isValidPartnerCodeFormat(code);
}

export function mapAmbassadorCodeRow(row: Record<string, unknown>): AmbassadorCode {
  return {
    id: row.id as string,
    ambassadorId: row.ambassador_id as string,
    code: row.code as string,
    rewardTier: row.reward_tier as string,
    rewardDays: Number(row.reward_days),
    isActive: Boolean(row.is_active),
    redemptionCount: Number(row.redemption_count || 0),
    notes: (row.notes as string | null) ?? null,
    createdAt: row.created_at as string,
  };
}

export async function lookupActiveAmbassadorCode(code: string) {
  const normalized = normalizeAmbassadorCode(code);
  if (!isValidAmbassadorCodeFormat(normalized)) return null;

  const { data, error } = await supabaseAdmin
    .from('ambassador_codes')
    .select('*, ambassadors!inner(id, name, status)')
    .ilike('code', normalized)
    .maybeSingle();

  if (error || !data) return null;

  const mapped = mapAmbassadorCodeRow(data as Record<string, unknown>);
  const ambassador = (data as { ambassadors?: { name?: string; status?: string } }).ambassadors;
  if (!mapped.isActive) return null;
  if (!ambassador || ambassador.status !== 'active') return null;

  return {
    ...mapped,
    ambassadorName: ambassador.name || 'Ambassador',
    ambassadorStatus: ambassador.status,
  };
}

export async function redeemAmbassadorCode(
  userId: string,
  code: string,
): Promise<AmbassadorRedeemResult> {
  const normalized = normalizeAmbassadorCode(code);
  if (!normalized) {
    return { ok: false, error: 'Code is required' };
  }

  // Crew-only: reject vessel accounts before hitting the RPC.
  const { data: userRow } = await supabaseAdmin
    .from('users')
    .select('role')
    .eq('id', userId)
    .maybeSingle();
  const role = String(userRow?.role || 'crew').toLowerCase().trim();
  if (role === 'vessel' || role === 'vesselmanager' || role === 'vessel_manager') {
    return {
      ok: false,
      error: 'Ambassador codes are for crew accounts only',
    };
  }

  const { resolvePlusPremiumBoostForUser } = await import('@/lib/vessel-crew-inclusion');
  if (await resolvePlusPremiumBoostForUser(userId)) {
    return {
      ok: false,
      error: 'Ambassador codes do not stack with SeaJourney Plus coverage',
    };
  }

  const { data, error } = await supabaseAdmin.rpc('redeem_ambassador_code', {
    p_user_id: userId,
    p_code: normalized,
  });

  if (error) {
    console.error('[ambassador] redeem RPC', error);
    return {
      ok: false,
      error:
        error.message?.includes('does not exist') || error.code === '42883'
          ? 'Run sql/create-ambassador-program.sql in Supabase first'
          : error.message || 'Could not apply code',
    };
  }

  const result = (data || {}) as AmbassadorRedeemResult;
  if (!result.ok) {
    return { ok: false, error: result.error || 'Could not apply code' };
  }
  return { ...result, type: 'ambassador' };
}

/**
 * Try ambassador code first; on Invalid code fall through to partner school codes.
 */
export async function redeemSignupCode(
  userId: string,
  code: string,
): Promise<
  | (AmbassadorRedeemResult & { kind: 'ambassador' })
  | { kind: 'partner'; ok: boolean; alreadyRedeemed?: boolean; companyName?: string; rewardTier?: string; rewardDays?: number; periodEnd?: string; error?: string }
> {
  const amb = await redeemAmbassadorCode(userId, code);
  if (amb.ok) {
    return { ...amb, kind: 'ambassador' };
  }
  if (amb.error && amb.error !== 'Invalid code') {
    return { ...amb, kind: 'ambassador' };
  }

  const { resolvePlusPremiumBoostForUser } = await import('@/lib/vessel-crew-inclusion');
  if (await resolvePlusPremiumBoostForUser(userId)) {
    return {
      kind: 'partner',
      ok: false,
      error: 'School codes do not stack with SeaJourney Plus coverage',
    };
  }

  const { redeemPartnerPromoCode } = await import('@/lib/partner-promo');
  const partner = await redeemPartnerPromoCode(userId, code);
  return { ...partner, kind: 'partner' };
}
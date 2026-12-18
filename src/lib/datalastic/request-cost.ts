/**
 * Datalastic reports DB credits on every response via `X-Request-Cost`.
 * Docs: https://docs.datalastic.com/ (Response Headers / Credit System)
 *
 * We persist that value into ais_fetch_log.provider_credits_used. When the
 * header is missing (proxy strip / older responses), we fall back to a fixed
 * estimate for known endpoints only — never invent a history/finder cost.
 */

import type { AisProviderEndpoint } from '@/lib/ais/fetch-audit-shared';

/** Fixed credit costs when X-Request-Cost is absent. Variable endpoints → null. */
const FIXED_SUCCESS_CREDITS: Partial<Record<AisProviderEndpoint, number>> = {
  vessel: 1, // Vessel Basic
  vessel_info: 1,
};

/**
 * Read `X-Request-Cost` from a fetch Response (header names are case-insensitive).
 * Returns null when absent or not a finite number.
 */
export function parseDatalasticRequestCost(headers: Headers): number | null {
  const raw =
    headers.get('x-request-cost') ??
    headers.get('X-Request-Cost') ??
    headers.get('x-requestcost');
  if (raw == null || raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/**
 * Credits to store for one provider call.
 * Prefer the header; otherwise estimate fixed endpoints; failures → 0 when we
 * know Datalastic does not bill them; otherwise null (unknown).
 */
export function resolveDatalasticCreditsUsed(opts: {
  headers: Headers | null;
  endpoint: AisProviderEndpoint;
  success: boolean;
}): number | null {
  if (opts.headers) {
    const reported = parseDatalasticRequestCost(opts.headers);
    if (reported != null) return reported;
  }
  if (!opts.success) {
    // Failed / empty lookups are not billed — only assert this for fixed endpoints.
    if (opts.endpoint in FIXED_SUCCESS_CREDITS) return 0;
    return 0;
  }
  return FIXED_SUCCESS_CREDITS[opts.endpoint] ?? null;
}

/**
 * Optional EUR estimate from credits. Only when DATALASTIC_EUR_PER_CREDIT is set
 * (e.g. 199/20000 for Starter ≈ 0.00995). Never invent a default price.
 */
export function creditsToEur(credits: number | null | undefined): number | null {
  if (credits == null || !Number.isFinite(credits)) return null;
  const raw = process.env.DATALASTIC_EUR_PER_CREDIT;
  if (!raw) return null;
  const rate = Number(raw);
  if (!Number.isFinite(rate) || rate < 0) return null;
  return Math.round(credits * rate * 10_000) / 10_000;
}

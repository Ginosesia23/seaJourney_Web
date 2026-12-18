import { admobAccountResource, getAdMobConfig, type AdMobConfig } from './config';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ADMOB_BASE = 'https://admob.googleapis.com/v1';

export class AdMobApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: string,
  ) {
    super(message);
    this.name = 'AdMobApiError';
  }
}

type TokenCache = { accessToken: string; expiresAtMs: number };
let tokenCache: TokenCache | null = null;

async function refreshAccessToken(config: AdMobConfig): Promise<string> {
  const now = Date.now();
  if (tokenCache && tokenCache.expiresAtMs > now + 60_000) {
    return tokenCache.accessToken;
  }

  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: config.refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const text = await res.text();
  if (!res.ok) {
    let hint = '';
    try {
      const errJson = JSON.parse(text) as { error?: string };
      if (errJson.error === 'unauthorized_client') {
        hint =
          ' — refresh token was not issued for this client ID/secret. In OAuth Playground: enable “Use your own OAuth credentials”, authorize admob.readonly offline, then replace ADMOB_REFRESH_TOKEN and restart the server.';
      }
    } catch {
      /* ignore */
    }
    throw new AdMobApiError(
      `AdMob OAuth refresh failed (${res.status})${hint}`,
      res.status,
      text.slice(0, 500),
    );
  }

  let json: { access_token?: string; expires_in?: number };
  try {
    json = JSON.parse(text) as { access_token?: string; expires_in?: number };
  } catch {
    throw new AdMobApiError('AdMob OAuth refresh returned invalid JSON', res.status, text.slice(0, 200));
  }
  if (!json.access_token) {
    throw new AdMobApiError('AdMob OAuth refresh missing access_token', res.status, text.slice(0, 200));
  }

  const expiresInSec = typeof json.expires_in === 'number' ? json.expires_in : 3600;
  tokenCache = {
    accessToken: json.access_token,
    expiresAtMs: now + expiresInSec * 1000,
  };
  return json.access_token;
}

export type AdMobReportDate = { year: number; month: number; day: number };

export type AdMobNetworkReportRow = {
  reportDate: string;
  appId: string;
  appName: string | null;
  estimatedEarningsMicros: number;
  impressions: number;
  clicks: number;
  adRequests: number;
  matchedRequests: number;
  currencyCode: string;
};

function toReportDate(isoDate: string): AdMobReportDate {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) throw new Error(`Invalid date: ${isoDate}`);
  return { year: y, month: m, day: d };
}

function metricInt(metric: unknown): number {
  if (!metric || typeof metric !== 'object') return 0;
  const m = metric as { integerValue?: string | number; microsValue?: string | number; doubleValue?: number };
  if (m.integerValue != null) {
    const n = typeof m.integerValue === 'number' ? m.integerValue : Number(m.integerValue);
    return Number.isFinite(n) ? n : 0;
  }
  if (m.microsValue != null) {
    const n = typeof m.microsValue === 'number' ? m.microsValue : Number(m.microsValue);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function dimValue(dim: unknown): string {
  if (!dim || typeof dim !== 'object') return '';
  const d = dim as { value?: string; displayLabel?: string };
  return typeof d.value === 'string' ? d.value : '';
}

function dimLabel(dim: unknown): string | null {
  if (!dim || typeof dim !== 'object') return null;
  const d = dim as { displayLabel?: string };
  return typeof d.displayLabel === 'string' && d.displayLabel ? d.displayLabel : null;
}

function formatYmd(value: string): string {
  // AdMob DATE dimension is often YYYYMMDD
  if (/^\d{8}$/.test(value)) {
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return value;
}

/**
 * Generate a network report sliced by DATE + APP.
 * Earnings amounts are in micros (divide by 1e6 for currency units).
 */
export async function fetchNetworkEarningsReport(opts: {
  startDate: string;
  endDate: string;
  currencyCode?: string;
}): Promise<{ currencyCode: string; rows: AdMobNetworkReportRow[] }> {
  const config = getAdMobConfig();
  const currencyCode = (opts.currencyCode || config.currencyCode).toUpperCase();
  const accessToken = await refreshAccessToken(config);
  const parent = admobAccountResource(config.publisherId);

  const res = await fetch(`${ADMOB_BASE}/${parent}/networkReport:generate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      reportSpec: {
        dateRange: {
          startDate: toReportDate(opts.startDate),
          endDate: toReportDate(opts.endDate),
        },
        dimensions: ['DATE', 'APP'],
        metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'AD_REQUESTS', 'MATCHED_REQUESTS'],
        localizationSettings: {
          currencyCode,
          languageCode: 'en-US',
        },
      },
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new AdMobApiError(`AdMob networkReport failed (${res.status})`, res.status, text.slice(0, 800));
  }

  let chunks: unknown[];
  try {
    chunks = JSON.parse(text) as unknown[];
  } catch {
    throw new AdMobApiError('AdMob networkReport returned invalid JSON', res.status, text.slice(0, 200));
  }
  if (!Array.isArray(chunks)) {
    throw new AdMobApiError('AdMob networkReport expected a JSON array', res.status);
  }

  const rows: AdMobNetworkReportRow[] = [];
  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== 'object') continue;
    const row = (chunk as { row?: unknown }).row;
    if (!row || typeof row !== 'object') continue;
    const r = row as {
      dimensionValues?: Record<string, unknown>;
      metricValues?: Record<string, unknown>;
    };
    const dims = r.dimensionValues || {};
    const metrics = r.metricValues || {};
    const dateRaw = dimValue(dims.DATE);
    if (!dateRaw) continue;

    rows.push({
      reportDate: formatYmd(dateRaw),
      appId: dimValue(dims.APP) || '',
      appName: dimLabel(dims.APP),
      estimatedEarningsMicros: metricInt(metrics.ESTIMATED_EARNINGS),
      impressions: metricInt(metrics.IMPRESSIONS),
      clicks: metricInt(metrics.CLICKS),
      adRequests: metricInt(metrics.AD_REQUESTS),
      matchedRequests: metricInt(metrics.MATCHED_REQUESTS),
      currencyCode,
    });
  }

  return { currencyCode, rows };
}
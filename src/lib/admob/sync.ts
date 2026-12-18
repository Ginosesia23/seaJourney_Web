import { format, subDays } from 'date-fns';

import { supabaseAdmin } from '@/lib/supabaseAdmin';

import { AdMobApiError, fetchNetworkEarningsReport } from './client';
import { getAdMobConfig, getAdMobConfigError } from './config';
import type { AdMobDailyRow, AdMobSyncResult } from './types';

function ymd(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

function microsToMoney(micros: number): number {
  return Math.round((micros / 1_000_000) * 1_000_000) / 1_000_000;
}

function toDailyRow(r: {
  reportDate: string;
  appId: string;
  appName: string | null;
  estimatedEarningsMicros: number;
  impressions: number;
  clicks: number;
  adRequests: number;
  matchedRequests: number;
  currencyCode: string;
}): AdMobDailyRow {
  const earnings = microsToMoney(r.estimatedEarningsMicros);
  const matchRate =
    r.adRequests > 0 ? Math.round((r.matchedRequests / r.adRequests) * 1000) / 10 : null;
  const ecpm =
    r.impressions > 0 ? Math.round((earnings / r.impressions) * 1000 * 100) / 100 : null;
  return {
    reportDate: r.reportDate,
    appId: r.appId,
    appName: r.appName,
    currencyCode: r.currencyCode,
    estimatedEarnings: earnings,
    estimatedEarningsMicros: r.estimatedEarningsMicros,
    impressions: r.impressions,
    clicks: r.clicks,
    adRequests: r.adRequests,
    matchedRequests: r.matchedRequests,
    matchRate,
    ecpm,
  };
}

/**
 * Pull AdMob network earnings for [startDate, endDate] and upsert into
 * admob_earnings_daily. Default window: last 7 days through yesterday
 * (AdMob estimated earnings for "today" are incomplete).
 */
export async function syncAdMobEarnings(opts?: {
  startDate?: string;
  endDate?: string;
  dryRun?: boolean;
  triggeredBy?: string;
  /** How many days back when dates omitted (ending yesterday). */
  lookbackDays?: number;
}): Promise<AdMobSyncResult> {
  const dryRun = opts?.dryRun === true;
  const triggeredBy = opts?.triggeredBy || 'cron';
  const configError = getAdMobConfigError();
  if (configError) {
    throw new Error(configError);
  }
  const config = getAdMobConfig();

  const lookback = opts?.lookbackDays ?? 7;
  const yesterday = subDays(new Date(), 1);
  const startDate = opts?.startDate || ymd(subDays(yesterday, lookback - 1));
  const endDate = opts?.endDate || ymd(yesterday);

  const { data: runInsert, error: runErr } = await supabaseAdmin
    .from('admob_sync_runs')
    .insert({
      status: dryRun ? 'dry_run' : 'running',
      start_date: startDate,
      end_date: endDate,
      triggered_by: triggeredBy,
    })
    .select('id')
    .maybeSingle();

  if (runErr) {
    // Table may not exist yet — still attempt the API call for dry-run diagnostics.
    console.warn('[admob-sync] could not insert sync run', runErr.message);
  }
  const runId = (runInsert as { id?: string } | null)?.id ?? null;

  try {
    const { currencyCode, rows } = await fetchNetworkEarningsReport({
      startDate,
      endDate,
      currencyCode: config.currencyCode,
    });

    const mapped = rows.map(toDailyRow);

    if (dryRun) {
      if (runId) {
        await supabaseAdmin
          .from('admob_sync_runs')
          .update({
            finished_at: new Date().toISOString(),
            status: 'dry_run',
            rows_upserted: mapped.length,
          })
          .eq('id', runId);
      }
      return {
        dryRun: true,
        startDate,
        endDate,
        rowsUpserted: mapped.length,
        currencyCode,
        sample: mapped.slice(0, 20),
      };
    }

    if (mapped.length > 0) {
      const payload = mapped.map((r) => ({
        report_date: r.reportDate,
        app_id: r.appId || '',
        app_name: r.appName,
        currency_code: r.currencyCode,
        estimated_earnings_micros: r.estimatedEarningsMicros,
        impressions: r.impressions,
        clicks: r.clicks,
        ad_requests: r.adRequests,
        matched_requests: r.matchedRequests,
        synced_at: new Date().toISOString(),
      }));

      const { error: upsertErr } = await supabaseAdmin
        .from('admob_earnings_daily')
        .upsert(payload, { onConflict: 'report_date,app_id' });

      if (upsertErr) {
        throw new Error(`admob_earnings_daily upsert failed: ${upsertErr.message}`);
      }
    }

    if (runId) {
      await supabaseAdmin
        .from('admob_sync_runs')
        .update({
          finished_at: new Date().toISOString(),
          status: 'succeeded',
          rows_upserted: mapped.length,
          error: null,
        })
        .eq('id', runId);
    }

    return {
      dryRun: false,
      startDate,
      endDate,
      rowsUpserted: mapped.length,
      currencyCode,
    };
  } catch (err) {
    const message =
      err instanceof AdMobApiError
        ? `${err.message}${err.body ? `: ${err.body}` : ''}`
        : err instanceof Error
          ? err.message
          : 'AdMob sync failed';

    if (runId) {
      await supabaseAdmin
        .from('admob_sync_runs')
        .update({
          finished_at: new Date().toISOString(),
          status: 'failed',
          error: message.slice(0, 2000),
        })
        .eq('id', runId);
    }
    throw err instanceof Error ? err : new Error(message);
  }
}
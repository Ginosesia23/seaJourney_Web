import {
  differenceInCalendarDays,
  format,
  min as minDate,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns';

import { supabaseAdmin } from '@/lib/supabaseAdmin';

import { getAdMobConfigError } from './config';
import type {
  AdMobPeriodTotals,
  AdMobRange,
  AdMobSummary,
  AdMobSyncStatus,
  AdMobTimeseries,
} from './types';

export class AdMobQueryError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = 'AdMobQueryError';
  }
}

const MIGRATION_HINT =
  'Run sql/add-admob-earnings.sql in the Supabase SQL editor, then trigger a sync from the AdMob earnings page or cron.';

function ymd(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

function microsToMoney(micros: number): number {
  return Math.round((Number(micros) / 1_000_000) * 1_000_000) / 1_000_000;
}

type DbRow = {
  report_date: string;
  app_id: string;
  app_name: string | null;
  currency_code: string;
  estimated_earnings_micros: number | string;
  impressions: number | string;
  clicks: number | string;
  ad_requests: number | string;
  matched_requests: number | string;
};

function n(v: number | string | null | undefined): number {
  const x = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function rangeWindow(range: AdMobRange): {
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
} {
  const end = subDays(new Date(), 1);

  if (range === 'mtd') {
    const start = startOfMonth(new Date());
    const effectiveStart = start > end ? end : start;
    const prevEnd = subDays(startOfMonth(new Date()), 1);
    const prevStart = startOfMonth(prevEnd);
    return { start: effectiveStart, end, prevStart, prevEnd };
  }

  if (range === 'last_month') {
    const thisMonthStart = startOfMonth(new Date());
    const lastEnd = subDays(thisMonthStart, 1);
    const lastStart = startOfMonth(lastEnd);
    const beforeEnd = subDays(lastStart, 1);
    const beforeStart = startOfMonth(beforeEnd);
    return { start: lastStart, end: lastEnd, prevStart: beforeStart, prevEnd: beforeEnd };
  }

  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const start = subDays(end, days - 1);
  const prevEnd = subDays(start, 1);
  const prevStart = subDays(prevEnd, days - 1);
  return { start, end, prevStart, prevEnd };
}

function emptyPeriod(label: string, start: Date, end: Date): AdMobPeriodTotals {
  return {
    label,
    start: ymd(start),
    end: ymd(end),
    estimatedEarnings: 0,
    impressions: 0,
    clicks: 0,
    adRequests: 0,
    daysWithData: 0,
  };
}

async function loadSyncStatus(): Promise<AdMobSyncStatus> {
  const configError = getAdMobConfigError();
  const { data, error } = await supabaseAdmin
    .from('admob_sync_runs')
    .select('finished_at, status, error, rows_upserted')
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    if (/relation .* does not exist/i.test(error.message) || error.code === '42P01') {
      return {
        configured: !configError,
        configError,
        lastSyncAt: null,
        lastSyncStatus: null,
        lastSyncError: null,
        lastSyncRows: null,
      };
    }
    console.warn('[admob] sync status query', error.message);
  }

  const row = data as {
    finished_at?: string | null;
    status?: string | null;
    error?: string | null;
    rows_upserted?: number | null;
  } | null;

  return {
    configured: !configError,
    configError,
    lastSyncAt: row?.finished_at ?? null,
    lastSyncStatus: row?.status ?? null,
    lastSyncError: row?.error ?? null,
    lastSyncRows: row?.rows_upserted ?? null,
  };
}

function emptySummary(range: AdMobRange, sync: AdMobSyncStatus): AdMobSummary {
  const { start, end } = rangeWindow(range);
  const mtdStart = startOfMonth(new Date());
  const mtdEnd = subDays(new Date(), 1);
  const lastEnd = subDays(mtdStart, 1);
  const lastStart = startOfMonth(lastEnd);
  const currency = (process.env.ADMOB_CURRENCY || 'USD').toUpperCase();

  return {
    configured: sync.configured,
    configError: sync.configError,
    currencyCode: currency,
    range,
    rangeStart: ymd(start),
    rangeEnd: ymd(end),
    estimatedEarnings: 0,
    previousEstimatedEarnings: 0,
    impressions: 0,
    clicks: 0,
    adRequests: 0,
    matchedRequests: 0,
    matchRate: null,
    ctr: null,
    ecpm: null,
    avgDailyEarnings: null,
    bestDay: null,
    monthToDate: emptyPeriod(format(mtdStart, 'MMM yyyy'), mtdStart > mtdEnd ? mtdEnd : mtdStart, mtdEnd),
    lastMonth: emptyPeriod(format(lastStart, 'MMM yyyy'), lastStart, lastEnd),
    sync,
    byApp: [],
    daily: [],
  };
}

type DayAgg = {
  earningsMicros: number;
  impressions: number;
  clicks: number;
  adRequests: number;
  matchedRequests: number;
};

function sumPeriod(
  byDate: Map<string, DayAgg>,
  startStr: string,
  endStr: string,
  label: string,
): AdMobPeriodTotals {
  let earningsMicros = 0;
  let impressions = 0;
  let clicks = 0;
  let adRequests = 0;
  let daysWithData = 0;
  for (const [date, v] of byDate) {
    if (date < startStr || date > endStr) continue;
    earningsMicros += v.earningsMicros;
    impressions += v.impressions;
    clicks += v.clicks;
    adRequests += v.adRequests;
    if (v.earningsMicros > 0 || v.impressions > 0 || v.adRequests > 0) daysWithData += 1;
  }
  return {
    label,
    start: startStr,
    end: endStr,
    estimatedEarnings: microsToMoney(earningsMicros),
    impressions,
    clicks,
    adRequests,
    daysWithData,
  };
}

export async function getAdMobSummary(range: AdMobRange = '30d'): Promise<AdMobSummary> {
  const sync = await loadSyncStatus();
  const { start, end, prevStart, prevEnd } = rangeWindow(range);

  const mtdEnd = subDays(new Date(), 1);
  const mtdStartRaw = startOfMonth(new Date());
  const mtdStart = mtdStartRaw > mtdEnd ? mtdEnd : mtdStartRaw;
  const lastMonthEnd = subDays(mtdStartRaw, 1);
  const lastMonthStart = startOfMonth(lastMonthEnd);

  const fetchStart = minDate([start, prevStart, mtdStart, lastMonthStart, subMonths(mtdEnd, 3)]);

  const { data, error } = await supabaseAdmin
    .from('admob_earnings_daily')
    .select(
      'report_date, app_id, app_name, currency_code, estimated_earnings_micros, impressions, clicks, ad_requests, matched_requests',
    )
    .gte('report_date', ymd(fetchStart))
    .lte('report_date', ymd(end));

  if (error) {
    if (/relation .* does not exist/i.test(error.message) || error.code === '42P01') {
      throw new AdMobQueryError('AdMob earnings table missing', MIGRATION_HINT);
    }
    throw new AdMobQueryError(error.message);
  }

  const rows = (data || []) as DbRow[];
  if (rows.length === 0) {
    return emptySummary(range, sync);
  }

  const currencyCode = rows[0]?.currency_code || (process.env.ADMOB_CURRENCY || 'USD').toUpperCase();
  const startStr = ymd(start);
  const endStr = ymd(end);
  const prevStartStr = ymd(prevStart);
  const prevEndStr = ymd(prevEnd);

  const byDate = new Map<string, DayAgg>();
  const byAppMap = new Map<
    string,
    {
      appId: string;
      appName: string | null;
      earningsMicros: number;
      impressions: number;
      clicks: number;
      adRequests: number;
    }
  >();

  let earningsMicros = 0;
  let prevEarningsMicros = 0;
  let impressions = 0;
  let clicks = 0;
  let adRequests = 0;
  let matchedRequests = 0;

  for (const row of rows) {
    const date = row.report_date;
    const micros = n(row.estimated_earnings_micros);
    const imps = n(row.impressions);
    const clk = n(row.clicks);
    const reqs = n(row.ad_requests);
    const matched = n(row.matched_requests);

    const day = byDate.get(date) || {
      earningsMicros: 0,
      impressions: 0,
      clicks: 0,
      adRequests: 0,
      matchedRequests: 0,
    };
    day.earningsMicros += micros;
    day.impressions += imps;
    day.clicks += clk;
    day.adRequests += reqs;
    day.matchedRequests += matched;
    byDate.set(date, day);

    if (date >= startStr && date <= endStr) {
      earningsMicros += micros;
      impressions += imps;
      clicks += clk;
      adRequests += reqs;
      matchedRequests += matched;

      const key = row.app_id || '';
      const existing = byAppMap.get(key);
      if (existing) {
        existing.earningsMicros += micros;
        existing.impressions += imps;
        existing.clicks += clk;
        existing.adRequests += reqs;
        if (!existing.appName && row.app_name) existing.appName = row.app_name;
      } else {
        byAppMap.set(key, {
          appId: key,
          appName: row.app_name,
          earningsMicros: micros,
          impressions: imps,
          clicks: clk,
          adRequests: reqs,
        });
      }
    } else if (date >= prevStartStr && date <= prevEndStr) {
      prevEarningsMicros += micros;
    }
  }

  const estimatedEarnings = microsToMoney(earningsMicros);
  const previousEstimatedEarnings = microsToMoney(prevEarningsMicros);

  const daily: AdMobSummary['daily'] = [];
  let bestDay: AdMobSummary['bestDay'] = null;
  let activeDays = 0;

  const cursorDays = Math.max(1, differenceInCalendarDays(end, start) + 1);
  for (let i = 0; i < cursorDays; i++) {
    const date = ymd(subDays(end, cursorDays - 1 - i));
    const v = byDate.get(date) || {
      earningsMicros: 0,
      impressions: 0,
      clicks: 0,
      adRequests: 0,
      matchedRequests: 0,
    };
    const earn = microsToMoney(v.earningsMicros);
    if (v.earningsMicros > 0 || v.impressions > 0 || v.adRequests > 0) activeDays += 1;
    if (!bestDay || earn > bestDay.estimatedEarnings) {
      bestDay = { date, estimatedEarnings: earn };
    }
    daily.push({
      date,
      estimatedEarnings: earn,
      impressions: v.impressions,
      clicks: v.clicks,
      adRequests: v.adRequests,
      ecpm: v.impressions > 0 ? Math.round((earn / v.impressions) * 1000 * 100) / 100 : null,
    });
  }
  daily.reverse(); // newest first for the table

  if (bestDay && bestDay.estimatedEarnings <= 0) bestDay = null;

  return {
    configured: sync.configured,
    configError: sync.configError,
    currencyCode,
    range,
    rangeStart: startStr,
    rangeEnd: endStr,
    estimatedEarnings,
    previousEstimatedEarnings,
    impressions,
    clicks,
    adRequests,
    matchedRequests,
    matchRate: adRequests > 0 ? Math.round((matchedRequests / adRequests) * 1000) / 10 : null,
    ctr: impressions > 0 ? Math.round((clicks / impressions) * 10000) / 100 : null,
    ecpm: impressions > 0 ? Math.round((estimatedEarnings / impressions) * 1000 * 100) / 100 : null,
    avgDailyEarnings: activeDays > 0 ? Math.round((estimatedEarnings / activeDays) * 100) / 100 : null,
    bestDay,
    monthToDate: sumPeriod(byDate, ymd(mtdStart), ymd(mtdEnd), format(mtdStart, 'MMM yyyy')),
    lastMonth: sumPeriod(byDate, ymd(lastMonthStart), ymd(lastMonthEnd), format(lastMonthStart, 'MMM yyyy')),
    sync,
    byApp: Array.from(byAppMap.values())
      .map((a) => {
        const earn = microsToMoney(a.earningsMicros);
        return {
          appId: a.appId,
          appName: a.appName,
          estimatedEarnings: earn,
          impressions: a.impressions,
          clicks: a.clicks,
          adRequests: a.adRequests,
          ecpm: a.impressions > 0 ? Math.round((earn / a.impressions) * 1000 * 100) / 100 : null,
          ctr: a.impressions > 0 ? Math.round((a.clicks / a.impressions) * 10000) / 100 : null,
        };
      })
      .sort((a, b) => b.estimatedEarnings - a.estimatedEarnings),
    daily,
  };
}

export async function getAdMobTimeseries(range: AdMobRange = '30d'): Promise<AdMobTimeseries> {
  const { start, end } = rangeWindow(range);
  const startStr = ymd(start);
  const endStr = ymd(end);
  const days = Math.max(1, differenceInCalendarDays(end, start) + 1);

  const { data, error } = await supabaseAdmin
    .from('admob_earnings_daily')
    .select('report_date, currency_code, estimated_earnings_micros, impressions, clicks, ad_requests')
    .gte('report_date', startStr)
    .lte('report_date', endStr)
    .order('report_date', { ascending: true });

  if (error) {
    if (/relation .* does not exist/i.test(error.message) || error.code === '42P01') {
      throw new AdMobQueryError('AdMob earnings table missing', MIGRATION_HINT);
    }
    throw new AdMobQueryError(error.message);
  }

  const rows = (data || []) as Array<{
    report_date: string;
    currency_code: string;
    estimated_earnings_micros: number | string;
    impressions: number | string;
    clicks: number | string;
    ad_requests: number | string;
  }>;

  const byDate = new Map<
    string,
    { earningsMicros: number; impressions: number; clicks: number; adRequests: number }
  >();

  for (let i = 0; i < days; i++) {
    byDate.set(ymd(subDays(end, days - 1 - i)), {
      earningsMicros: 0,
      impressions: 0,
      clicks: 0,
      adRequests: 0,
    });
  }

  for (const row of rows) {
    const bucket = byDate.get(row.report_date);
    if (!bucket) continue;
    bucket.earningsMicros += n(row.estimated_earnings_micros);
    bucket.impressions += n(row.impressions);
    bucket.clicks += n(row.clicks);
    bucket.adRequests += n(row.ad_requests);
  }

  const currencyCode =
    rows[0]?.currency_code || (process.env.ADMOB_CURRENCY || 'USD').toUpperCase();

  return {
    range,
    currencyCode,
    points: Array.from(byDate.entries()).map(([date, v]) => ({
      date,
      estimatedEarnings: microsToMoney(v.earningsMicros),
      impressions: v.impressions,
      clicks: v.clicks,
      adRequests: v.adRequests,
    })),
  };
}
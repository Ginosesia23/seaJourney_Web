'use client';

import { useCallback, useState } from 'react';
import { format } from 'date-fns';
import { Loader2, Megaphone, RefreshCw } from 'lucide-react';

import { AdMobDailyTable } from '@/components/admin/admob/daily-table';
import { AdMobEarningsChart } from '@/components/admin/admob/earnings-chart';
import {
  AdMobKpiGridSkeleton,
  AdMobMonthHighlight,
  AdMobSummaryKpis,
} from '@/components/admin/admob/summary-cards';
import { useAdminGate, useAdminMonitorQuery } from '@/components/admin/ais-monitor/hooks';
import {
  StudioEmpty,
  StudioError,
  StudioPageHeader,
  StudioPanel,
  studioTable,
} from '@/components/admin/ais-monitor/studio';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { fmtNumber, fmtPercent } from '@/components/admin/ais-monitor/format';
import type { AdMobRange, AdMobSummary, AdMobTimeseries } from '@/lib/admob/types';
import { useSupabase } from '@/supabase';

function moneyFmt(currency: string, n: number): string {
  try {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

function syncDaysForRange(range: AdMobRange): number {
  if (range === '90d') return 90;
  if (range === 'last_month' || range === 'mtd') return 45;
  if (range === '7d') return 14;
  return 40;
}

/**
 * Admin AdMob earnings. Page reads /api/admin/admob/* (DB cache only).
 * Sync pulls from Google AdMob Reporting API via cron or the Sync button.
 */
export default function AdminAdMobEarningsPage() {
  const { isAdmin, isChecking } = useAdminGate();
  const { supabase } = useSupabase();
  const [range, setRange] = useState<AdMobRange>('mtd');
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const summary = useAdminMonitorQuery<AdMobSummary>(`/api/admin/admob/summary?range=${range}`, {
    enabled: isAdmin,
    pollMs: null,
  });
  const series = useAdminMonitorQuery<AdMobTimeseries>(`/api/admin/admob/timeseries?range=${range}`, {
    enabled: isAdmin,
    pollMs: null,
  });

  const refreshAll = useCallback(() => {
    void summary.refetch();
    void series.refetch();
  }, [summary, series]);

  const runSync = useCallback(
    async (dryRun: boolean) => {
      setSyncing(true);
      setSyncMessage(null);
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const res = await fetch('/api/admin/admob/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
          body: JSON.stringify({ dryRun, days: syncDaysForRange(range) }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          rowsUpserted?: number;
          startDate?: string;
          endDate?: string;
        };
        if (!res.ok) {
          setSyncMessage(body.error || `Sync failed (${res.status})`);
          return;
        }
        setSyncMessage(
          dryRun
            ? `Dry run OK — ${body.rowsUpserted ?? 0} rows for ${body.startDate} → ${body.endDate}`
            : `Synced ${body.rowsUpserted ?? 0} rows (${body.startDate} → ${body.endDate})`,
        );
        if (!dryRun) refreshAll();
      } catch (e) {
        setSyncMessage(e instanceof Error ? e.message : 'Sync failed');
      } finally {
        setSyncing(false);
      }
    },
    [supabase, range, refreshAll],
  );

  if (isChecking) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-8 w-64" />
        <AdMobKpiGridSkeleton />
      </div>
    );
  }
  if (!isAdmin) return null;

  const refreshing = summary.isRefreshing || series.isRefreshing;
  const configError = summary.data?.configError || summary.data?.sync?.configError;
  const hint = summary.hint || series.hint;

  return (
    <div className="flex flex-col gap-6">
      <StudioPageHeader
        icon={Megaphone}
        crumbs={['Revenue', 'AdMob earnings']}
        title="AdMob earnings"
        description="Estimated ad revenue from Google AdMob. Cached daily — opening this page never calls Google."
        actions={
          <>
            {summary.lastUpdated ? (
              <div className="hidden h-8 items-center gap-1.5 rounded-md border border-border bg-muted/40 px-3 text-xs text-muted-foreground md:flex">
                Updated
                <span className="font-mono tabular-nums text-foreground">
                  {format(summary.lastUpdated, 'HH:mm:ss')}
                </span>
              </div>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-md border-border text-xs"
              onClick={refreshAll}
              disabled={refreshing || syncing}
            >
              {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Refresh
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 rounded-md border-border text-xs"
              onClick={() => void runSync(true)}
              disabled={syncing}
            >
              Dry run
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 rounded-md text-xs"
              onClick={() => void runSync(false)}
              disabled={syncing}
            >
              {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Sync now
            </Button>
          </>
        }
      />

      {configError ? <StudioError message={`AdMob not configured — ${configError}`} /> : null}

      {(summary.error || series.error) && !configError ? (
        <StudioError message={summary.error || series.error || 'Could not load AdMob data'} hint={hint} />
      ) : null}

      {syncMessage ? (
        <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          {syncMessage}
        </div>
      ) : null}

      {summary.data?.sync?.lastSyncAt ? (
        <div className="text-xs text-muted-foreground">
          Last sync:{' '}
          <span className="tabular-nums text-foreground">
            {format(new Date(summary.data.sync.lastSyncAt), 'dd MMM yyyy, HH:mm')}
          </span>
          {summary.data.sync.lastSyncStatus ? (
            <>
              {' '}
              · <span className="capitalize">{summary.data.sync.lastSyncStatus}</span>
            </>
          ) : null}
          {summary.data.sync.lastSyncRows != null ? (
            <> · {summary.data.sync.lastSyncRows} rows</>
          ) : null}
          {summary.data.sync.lastSyncError ? (
            <span className="text-destructive"> · {summary.data.sync.lastSyncError}</span>
          ) : null}
        </div>
      ) : null}

      {summary.isLoading && !summary.data ? <AdMobKpiGridSkeleton /> : null}
      {summary.data ? (
        <>
          <AdMobMonthHighlight summary={summary.data} />
          <AdMobSummaryKpis summary={summary.data} />
        </>
      ) : null}

      <AdMobEarningsChart
        series={series.data}
        range={range}
        onRangeChange={setRange}
        isLoading={series.isLoading}
      />

      <AdMobDailyTable summary={summary.data} />

      <StudioPanel
        title="By app"
        description="Estimated earnings broken down by AdMob app for the selected range."
      >
        {!summary.data?.byApp?.length ? (
          <StudioEmpty>No app breakdown yet. Sync earnings to populate per-app totals.</StudioEmpty>
        ) : (
          <div className={studioTable.wrap}>
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className={studioTable.headRow}>
                  <th className={`${studioTable.head} px-4 text-left`}>App</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Earnings</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Impressions</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Clicks</th>
                  <th className={`${studioTable.head} px-4 text-right`}>eCPM</th>
                  <th className={`${studioTable.head} px-4 text-right`}>CTR</th>
                </tr>
              </thead>
              <tbody>
                {summary.data.byApp.map((app) => (
                  <tr key={app.appId || 'account'} className={studioTable.row}>
                    <td className={`${studioTable.cell} px-4`}>
                      <div className="font-medium text-foreground">{app.appName || 'Unknown app'}</div>
                      {app.appId ? (
                        <div className="truncate font-mono text-[11px] text-muted-foreground">{app.appId}</div>
                      ) : null}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-right tabular-nums`}>
                      {moneyFmt(summary.data.currencyCode, app.estimatedEarnings)}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-right tabular-nums`}>
                      {fmtNumber(app.impressions)}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-right tabular-nums`}>
                      {fmtNumber(app.clicks)}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-right tabular-nums text-muted-foreground`}>
                      {app.ecpm != null ? moneyFmt(summary.data.currencyCode, app.ecpm) : '—'}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-right tabular-nums text-muted-foreground`}>
                      {app.ctr != null ? fmtPercent(app.ctr) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StudioPanel>
    </div>
  );
}
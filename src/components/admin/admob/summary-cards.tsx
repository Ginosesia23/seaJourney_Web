'use client';

import { format, parseISO } from 'date-fns';

import { StatTile, StatTileSkeletonGrid, type StatTileData } from '@/components/admin/ais-monitor/studio';
import { fmtNumber, fmtPercent } from '@/components/admin/ais-monitor/format';
import type { AdMobSummary } from '@/lib/admob/types';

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

function changeHint(current: number, previous: number): string | undefined {
  if (previous === 0 && current === 0) return undefined;
  if (previous === 0) return 'vs prior period · new';
  const pct = Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct}% vs prior ${current >= previous ? '↑' : '↓'}`;
}

export function AdMobKpiGridSkeleton() {
  return <StatTileSkeletonGrid count={8} />;
}

export function AdMobMonthHighlight({ summary }: { summary: AdMobSummary }) {
  const c = summary.currencyCode;
  const mtd = summary.monthToDate;
  const last = summary.lastMonth;
  const vsLast =
    last.estimatedEarnings > 0
      ? Math.round(((mtd.estimatedEarnings - last.estimatedEarnings) / last.estimatedEarnings) * 1000) / 10
      : null;

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="overflow-hidden rounded-md border border-border bg-background">
        <div className="border-b border-border bg-muted/40 px-4 py-2.5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            This month · {mtd.label}
          </p>
        </div>
        <div className="px-4 py-4">
          <p className="font-mono text-2xl font-medium tabular-nums text-emerald-600">
            {moneyFmt(c, mtd.estimatedEarnings)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {fmtNumber(mtd.impressions)} impressions · {mtd.daysWithData} day
            {mtd.daysWithData === 1 ? '' : 's'} with data
            {vsLast != null ? (
              <>
                {' '}
                · {vsLast >= 0 ? '+' : ''}
                {vsLast}% vs {last.label}
              </>
            ) : null}
          </p>
        </div>
      </div>
      <div className="overflow-hidden rounded-md border border-border bg-background">
        <div className="border-b border-border bg-muted/40 px-4 py-2.5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Last month · {last.label}
          </p>
        </div>
        <div className="px-4 py-4">
          <p className="font-mono text-2xl font-medium tabular-nums text-foreground">
            {moneyFmt(c, last.estimatedEarnings)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {fmtNumber(last.impressions)} impressions · {last.daysWithData} day
            {last.daysWithData === 1 ? '' : 's'} with data
          </p>
        </div>
      </div>
    </div>
  );
}

export function AdMobSummaryKpis({ summary }: { summary: AdMobSummary }) {
  const c = summary.currencyCode;
  const tiles: StatTileData[] = [
    {
      label: 'Period earnings',
      value: moneyFmt(c, summary.estimatedEarnings),
      hint: changeHint(summary.estimatedEarnings, summary.previousEstimatedEarnings),
      tone: 'emerald',
    },
    {
      label: 'Avg / day',
      value: summary.avgDailyEarnings != null ? moneyFmt(c, summary.avgDailyEarnings) : '—',
      hint: 'Days with activity only',
      tone: 'sky',
    },
    {
      label: 'Best day',
      value: summary.bestDay ? moneyFmt(c, summary.bestDay.estimatedEarnings) : '—',
      hint: summary.bestDay
        ? format(parseISO(summary.bestDay.date), 'd MMM yyyy')
        : undefined,
      tone: 'default',
    },
    {
      label: 'Impressions',
      value: fmtNumber(summary.impressions),
      tone: 'default',
    },
    {
      label: 'Clicks',
      value: fmtNumber(summary.clicks),
      tone: 'default',
    },
    {
      label: 'eCPM',
      value: summary.ecpm != null ? moneyFmt(c, summary.ecpm) : '—',
      hint: 'Earnings per 1k impressions',
      tone: 'sky',
    },
    {
      label: 'CTR',
      value: summary.ctr != null ? fmtPercent(summary.ctr) : '—',
      tone: 'muted',
    },
    {
      label: 'Match rate',
      value: summary.matchRate != null ? fmtPercent(summary.matchRate) : '—',
      hint: 'Matched / ad requests',
      tone: 'muted',
    },
  ];

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
      {tiles.map((t) => (
        <StatTile key={t.label} tile={t} />
      ))}
    </div>
  );
}
'use client';

import { format, parseISO } from 'date-fns';
import { BarChart3 } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { Skeleton } from '@/components/ui/skeleton';
import {
  SegmentedControl,
  STUDIO_CHART,
  StudioEmpty,
  StudioPanel,
} from '@/components/admin/ais-monitor/studio';
import type { AdMobRange, AdMobTimeseries } from '@/lib/admob/types';

const RANGES: { id: AdMobRange; label: string }[] = [
  { id: 'mtd', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: '90d', label: '90d' },
];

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

type ChartRow = {
  label: string;
  fullLabel: string;
  earnings: number;
  impressions: number;
  clicks: number;
};

function toRows(series: AdMobTimeseries): ChartRow[] {
  return series.points.map((p) => {
    const d = parseISO(p.date);
    return {
      label: format(d, 'd MMM'),
      fullLabel: format(d, 'EEE d MMM yyyy'),
      earnings: p.estimatedEarnings,
      impressions: p.impressions,
      clicks: p.clicks,
    };
  });
}

function EarningsTooltip({
  active,
  payload,
  currency,
}: {
  active?: boolean;
  payload?: { payload: ChartRow }[];
  currency: string;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0]!.payload;
  return (
    <div className="rounded-md border border-border bg-background px-3 py-2 text-xs shadow-sm">
      <div className="font-medium text-foreground">{row.fullLabel}</div>
      <div className="mt-1 tabular-nums text-emerald-600">{moneyFmt(currency, row.earnings)}</div>
      <div className="mt-0.5 text-muted-foreground">
        {row.impressions.toLocaleString('en-GB')} impressions · {row.clicks.toLocaleString('en-GB')} clicks
      </div>
    </div>
  );
}

export function AdMobEarningsChart({
  series,
  range,
  onRangeChange,
  isLoading,
}: {
  series: AdMobTimeseries | null;
  range: AdMobRange;
  onRangeChange: (r: AdMobRange) => void;
  isLoading?: boolean;
}) {
  const rows = series ? toRows(series) : [];
  const currency = series?.currencyCode || 'USD';
  const hasData = rows.some((r) => r.earnings > 0 || r.impressions > 0);

  return (
    <StudioPanel
      title="Estimated earnings"
      description="Daily AdMob estimated earnings (cached). Figures can revise until Google finalises the day."
      icon={BarChart3}
      action={<SegmentedControl value={range} onChange={onRangeChange} options={RANGES} ariaLabel="Range" />}
    >
      {isLoading && !series ? (
        <div className="p-4">
          <Skeleton className="h-[280px] w-full rounded-md" />
        </div>
      ) : !hasData ? (
        <StudioEmpty>
          No earnings data yet. Run a sync after configuring AdMob credentials, or widen the date range.
        </StudioEmpty>
      ) : (
        <div className="h-[300px] w-full p-2 pt-4">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="admobEarningsFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={STUDIO_CHART.success} stopOpacity={0.28} />
                  <stop offset="100%" stopColor={STUDIO_CHART.success} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" className="stroke-border" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                tickLine={false}
                axisLine={false}
                width={56}
                tickFormatter={(v: number) => moneyFmt(currency, v)}
              />
              <Tooltip
                content={<EarningsTooltip currency={currency} />}
                cursor={{ stroke: 'hsl(var(--border))' }}
              />
              <Area
                type="monotone"
                dataKey="earnings"
                stroke={STUDIO_CHART.success}
                fill="url(#admobEarningsFill)"
                strokeWidth={2}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </StudioPanel>
  );
}
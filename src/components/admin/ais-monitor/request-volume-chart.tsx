'use client';

import { format, parseISO } from 'date-fns';
import { BarChart3 } from 'lucide-react';
import {
  Bar,
  Brush,
  CartesianGrid,
  ComposedChart,
  Legend as RechartsLegend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { Skeleton } from '@/components/ui/skeleton';
import type {
  AisMonitorRange,
  AisMonitorTimeseries,
  AisMonitorTimeseriesBucket,
} from '@/lib/ais/monitor/types';

import { fmtCredits, fmtMs, fmtNumber } from './format';
import { SegmentedControl, STUDIO_CHART, StudioEmpty, StudioPanel } from './studio';

type ChartRow = {
  label: string;
  fullLabel: string;
  succeeded: number;
  failed: number;
  total: number;
  avgMs: number | null;
  successRate: number | null;
  credits: number;
};

const RANGES: { id: AisMonitorRange; label: string }[] = [
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
];

const BUCKET_HINT: Record<AisMonitorTimeseriesBucket, string> = {
  '15min': '15-minute buckets',
  hour: 'Hourly buckets',
  '6hour': '6-hour buckets',
  day: 'Daily buckets',
};

function axisLabel(d: Date, bucket: AisMonitorTimeseriesBucket): string {
  if (bucket === '15min') {
    // Emphasize hour starts; keep minutes for mid-hour ticks.
    return d.getUTCMinutes() === 0 ? format(d, 'HH:mm') : format(d, ':mm');
  }
  if (bucket === 'hour') {
    return d.getUTCHours() === 0 ? format(d, 'd MMM') : format(d, 'HH:mm');
  }
  if (bucket === '6hour') {
    return format(d, 'd MMM HH:mm');
  }
  return format(d, 'd MMM');
}

function fullLabel(d: Date, bucket: AisMonitorTimeseriesBucket): string {
  if (bucket === '15min') return format(d, 'EEE d MMM yyyy · HH:mm') + '–' + format(new Date(d.getTime() + 15 * 60_000), 'HH:mm');
  if (bucket === 'hour') return format(d, 'EEE d MMM yyyy · HH:00');
  if (bucket === '6hour') {
    return (
      format(d, 'EEE d MMM yyyy · HH:mm') +
      '–' +
      format(new Date(d.getTime() + 6 * 3_600_000), 'HH:mm')
    );
  }
  return format(d, 'EEE d MMM yyyy');
}

function toRows(series: AisMonitorTimeseries): ChartRow[] {
  return series.points.map((p) => {
    const d = parseISO(p.bucketStart);
    const total = p.total;
    return {
      label: axisLabel(d, series.bucket),
      fullLabel: fullLabel(d, series.bucket),
      succeeded: p.succeeded,
      failed: p.failed,
      total,
      avgMs: p.avgResponseMs,
      successRate: total > 0 ? Math.round((p.succeeded / total) * 1000) / 10 : null,
      credits: p.creditsTotal ?? 0,
    };
  });
}

function VolumeTooltip({ active, payload }: { active?: boolean; payload?: { payload: ChartRow }[] }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]!.payload;
  return (
    <div style={STUDIO_CHART.tooltip} className="min-w-[180px] px-3 py-2 shadow-sm">
      <p className="mb-1.5 text-xs font-medium text-foreground">{row.fullLabel} UTC</p>
      <div className="space-y-0.5 text-[11px]">
        <p className="flex justify-between gap-6">
          <span className="text-muted-foreground">Total</span>
          <span className="font-mono tabular-nums">{fmtNumber(row.total)}</span>
        </p>
        <p className="flex justify-between gap-6">
          <span className="text-emerald-700 dark:text-emerald-400">Success</span>
          <span className="font-mono tabular-nums">{fmtNumber(row.succeeded)}</span>
        </p>
        <p className="flex justify-between gap-6">
          <span className="text-destructive">Failed</span>
          <span className="font-mono tabular-nums">{fmtNumber(row.failed)}</span>
        </p>
        <p className="flex justify-between gap-6">
          <span className="text-muted-foreground">Success rate</span>
          <span className="font-mono tabular-nums">
            {row.successRate == null ? '—' : `${row.successRate}%`}
          </span>
        </p>
        <p className="flex justify-between gap-6 border-t border-border pt-1">
          <span className="text-sky-700 dark:text-sky-400">Avg latency</span>
          <span className="font-mono tabular-nums">{fmtMs(row.avgMs)}</span>
        </p>
        <p className="flex justify-between gap-6">
          <span className="text-violet-700 dark:text-violet-400">Credits</span>
          <span className="font-mono tabular-nums">{fmtCredits(row.credits)}</span>
        </p>
      </div>
    </div>
  );
}

function ChartLegend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-sm" style={{ background: STUDIO_CHART.success }} /> Success
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-sm" style={{ background: STUDIO_CHART.failed }} /> Failed
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span
          className="h-0.5 w-3 rounded-full"
          style={{ background: 'hsl(199 89% 48%)' }}
        />{' '}
        Avg latency
      </span>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'default' | 'destructive' | 'emerald' | 'sky';
}) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p
        className={
          tone === 'destructive'
            ? 'font-mono text-sm tabular-nums text-destructive'
            : tone === 'emerald'
              ? 'font-mono text-sm tabular-nums text-emerald-700 dark:text-emerald-400'
              : tone === 'sky'
                ? 'font-mono text-sm tabular-nums text-sky-700 dark:text-sky-400'
                : 'font-mono text-sm tabular-nums text-foreground'
        }
      >
        {value}
      </p>
    </div>
  );
}

export function RequestVolumeChart({
  series,
  isLoading,
  range,
  onRangeChange,
  title = 'Request volume',
  description,
}: {
  series: AisMonitorTimeseries | null;
  isLoading: boolean;
  range: AisMonitorRange;
  onRangeChange: (r: AisMonitorRange) => void;
  title?: string;
  description?: string;
}) {
  const rows = series ? toRows(series) : [];
  const total = rows.reduce((a, r) => a + r.total, 0);
  const failed = rows.reduce((a, r) => a + r.failed, 0);
  const succeeded = rows.reduce((a, r) => a + r.succeeded, 0);
  const activeBuckets = rows.filter((r) => r.total > 0);
  const peak = rows.reduce<ChartRow | null>(
    (best, row) => (!best || row.total > best.total ? row : best),
    null,
  );
  const latencySamples = rows.filter((r) => r.avgMs != null && r.total > 0);
  const avgLatency =
    latencySamples.length > 0
      ? Math.round(
          latencySamples.reduce((a, r) => a + (r.avgMs as number), 0) /
            latencySamples.length,
        )
      : null;
  const successRate = total > 0 ? Math.round((succeeded / total) * 1000) / 10 : null;
  const meanPerBucket =
    activeBuckets.length > 0 ? Math.round((total / activeBuckets.length) * 10) / 10 : 0;
  const creditsTotal = rows.reduce((a, r) => a + r.credits, 0);

  const bucketHint = series ? BUCKET_HINT[series.bucket] : null;
  const resolvedDescription =
    description ??
    (bucketHint
      ? `Provider requests · ${bucketHint} (UTC) · cached reads excluded · drag the brush to zoom`
      : 'Provider requests per bucket (UTC) · cached reads excluded');

  const tickInterval =
    series?.bucket === '15min'
      ? 3 // every hour
      : series?.bucket === 'hour'
        ? 5
        : series?.bucket === '6hour'
          ? 1
          : 0;

  return (
    <StudioPanel
      title={title}
      icon={BarChart3}
      description={resolvedDescription}
      action={
        <SegmentedControl
          value={range}
          onChange={onRangeChange}
          options={RANGES}
          ariaLabel="Chart range"
        />
      }
      className="h-full"
    >
      <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="grid grid-cols-2 gap-x-5 gap-y-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Total" value={series ? fmtNumber(total) : '—'} />
          <Stat
            label="Failed"
            value={series ? fmtNumber(failed) : '—'}
            tone={failed ? 'destructive' : 'default'}
          />
          <Stat
            label="Success"
            value={successRate == null ? '—' : `${successRate}%`}
            tone="emerald"
          />
          <Stat
            label="Peak bucket"
            value={peak && peak.total > 0 ? fmtNumber(peak.total) : '—'}
          />
          <Stat
            label="Avg latency"
            value={fmtMs(avgLatency)}
            tone="sky"
          />
          <Stat
            label="Credits"
            value={series ? fmtCredits(creditsTotal) : '—'}
          />
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <ChartLegend />
          {series && activeBuckets.length > 0 ? (
            <p className="text-[10px] text-muted-foreground">
              <span className="font-mono tabular-nums">{activeBuckets.length}</span> active /{' '}
              <span className="font-mono tabular-nums">{rows.length}</span> buckets · mean{' '}
              <span className="font-mono tabular-nums">{fmtNumber(meanPerBucket)}</span>
              /active
              {peak && peak.total > 0 ? (
                <>
                  {' '}
                  · peak at <span className="font-mono">{peak.fullLabel.split(' · ')[1] ?? peak.label}</span>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>

      {isLoading && !series ? (
        <div className="p-4">
          <Skeleton className="h-80 w-full rounded-md" />
        </div>
      ) : rows.length === 0 ? (
        <StudioEmpty>No data for this range.</StudioEmpty>
      ) : (
        <div className="h-80 w-full px-1 py-2 sm:px-2 sm:py-3">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 10 }}
                interval={tickInterval}
                minTickGap={8}
              />
              <YAxis
                yAxisId="req"
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11 }}
                width={36}
              />
              <YAxis
                yAxisId="ms"
                orientation="right"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 10 }}
                width={44}
                tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}s` : `${v}`)}
              />
              <Tooltip content={<VolumeTooltip />} cursor={{ fill: 'hsl(var(--muted))', fillOpacity: 0.45 }} />
              <RechartsLegend content={() => null} />
              {meanPerBucket > 0 ? (
                <ReferenceLine
                  yAxisId="req"
                  y={meanPerBucket}
                  stroke="hsl(var(--muted-foreground))"
                  strokeDasharray="4 4"
                  strokeOpacity={0.55}
                />
              ) : null}
              <Bar
                yAxisId="req"
                dataKey="succeeded"
                name="Success"
                stackId="req"
                fill={STUDIO_CHART.success}
                fillOpacity={0.8}
                maxBarSize={series.bucket === '15min' ? 8 : 18}
              />
              <Bar
                yAxisId="req"
                dataKey="failed"
                name="Failed"
                stackId="req"
                fill={STUDIO_CHART.failed}
                fillOpacity={0.85}
                radius={[2, 2, 0, 0]}
                maxBarSize={series.bucket === '15min' ? 8 : 18}
              />
              <Line
                yAxisId="ms"
                type="monotone"
                dataKey="avgMs"
                name="Avg latency"
                stroke="hsl(199 89% 48%)"
                strokeWidth={1.75}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Brush
                dataKey="label"
                height={22}
                stroke="hsl(var(--border))"
                fill="hsl(var(--muted))"
                travellerWidth={8}
                tickFormatter={() => ''}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </StudioPanel>
  );
}

'use client';

import { format, parseISO } from 'date-fns';
import { CalendarDays } from 'lucide-react';

import { fmtNumber } from '@/components/admin/ais-monitor/format';
import { StudioEmpty, StudioPanel, studioTable } from '@/components/admin/ais-monitor/studio';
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

export function AdMobDailyTable({ summary }: { summary: AdMobSummary | null }) {
  const rows = summary?.daily ?? [];
  const currency = summary?.currencyCode || 'USD';
  const hasData = rows.some((r) => r.estimatedEarnings > 0 || r.impressions > 0);

  return (
    <StudioPanel
      title="Daily breakdown"
      description={`${summary?.rangeStart || '—'} → ${summary?.rangeEnd || '—'} · newest first`}
      icon={CalendarDays}
    >
      {!hasData ? (
        <StudioEmpty>No daily rows for this range yet.</StudioEmpty>
      ) : (
        <div className={studioTable.wrap}>
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className={studioTable.headRow}>
                <th className={`${studioTable.head} px-4 text-left`}>Date</th>
                <th className={`${studioTable.head} px-4 text-right`}>Earnings</th>
                <th className={`${studioTable.head} px-4 text-right`}>Impressions</th>
                <th className={`${studioTable.head} px-4 text-right`}>Clicks</th>
                <th className={`${studioTable.head} px-4 text-right`}>eCPM</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.date} className={studioTable.row}>
                  <td className={`${studioTable.cell} px-4`}>
                    {format(parseISO(row.date), 'EEE d MMM yyyy')}
                  </td>
                  <td className={`${studioTable.cell} px-4 text-right font-mono tabular-nums`}>
                    {moneyFmt(currency, row.estimatedEarnings)}
                  </td>
                  <td className={`${studioTable.cell} px-4 text-right tabular-nums`}>
                    {fmtNumber(row.impressions)}
                  </td>
                  <td className={`${studioTable.cell} px-4 text-right tabular-nums`}>
                    {fmtNumber(row.clicks)}
                  </td>
                  <td className={`${studioTable.cell} px-4 text-right tabular-nums text-muted-foreground`}>
                    {row.ecpm != null ? moneyFmt(currency, row.ecpm) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </StudioPanel>
  );
}
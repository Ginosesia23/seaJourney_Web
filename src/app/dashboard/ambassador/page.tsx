'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { format, parseISO } from 'date-fns';
import {
  Banknote,
  Copy,
  Handshake,
  Link2,
  Loader2,
  RefreshCw,
  Users,
} from 'lucide-react';

import { useAdminMonitorQuery } from '@/components/admin/ais-monitor/hooks';
import {
  MiniStat,
  Pill,
  StatTile,
  StatTileSkeletonGrid,
  StudioEmpty,
  StudioError,
  StudioPageHeader,
  StudioPanel,
  studioTable,
  type StatTileData,
} from '@/components/admin/ais-monitor/studio';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import type { AmbassadorPortalSummary } from '@/lib/ambassador/types';

function money(n: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 2,
  }).format(n);
}

type PortalResponse = AmbassadorPortalSummary & {
  isAmbassador?: boolean;
  error?: string;
  hint?: string;
};

export default function AmbassadorPortalPage() {
  const router = useRouter();
  const { toast } = useToast();
  const portal = useAdminMonitorQuery<PortalResponse>('/api/ambassador/portal', {
    enabled: true,
    pollMs: null,
  });

  useEffect(() => {
    if (portal.error && /not an ambassador/i.test(portal.error)) {
      router.replace('/dashboard');
    }
  }, [portal.error, router]);

  const copyLink = async (code: string) => {
    const url = `${window.location.origin}/signup?code=${encodeURIComponent(code)}`;
    await navigator.clipboard.writeText(url);
    toast({ title: 'Signup link copied' });
  };

  if (portal.isLoading && !portal.data) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-56" />
        <StatTileSkeletonGrid count={6} />
      </div>
    );
  }

  if (portal.error && !portal.data) {
    return <StudioError message={portal.error} hint={portal.hint} />;
  }

  if (!portal.data) return null;

  const data = portal.data;
  const activeCodes = data.codes.filter((c) => c.isActive);

  const tiles: StatTileData[] = [
    {
      label: 'Signups (all time)',
      value: data.totals.signupsTotal,
      icon: Users,
      tone: 'default',
    },
    {
      label: 'Signups this month',
      value: data.totals.signupsThisMonth,
      tone: 'sky',
    },
    {
      label: 'Paid conversions',
      value: data.totals.convertedPaid,
      hint: 'Count only — no personal details',
      tone: 'default',
    },
    {
      label: 'Held',
      value: money(data.totals.heldGbp),
      hint: `${data.holdDays}-day refund window`,
      tone: 'amber',
    },
    {
      label: 'Payable now',
      value: money(data.totals.payableGbp),
      tone: 'emerald',
    },
    {
      label: 'Paid out',
      value: money(data.totals.lifetimePaidGbp),
      icon: Banknote,
      tone: 'muted',
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <StudioPageHeader
        icon={Handshake}
        crumbs={['Account', 'Ambassador']}
        title="Your referrals"
        description="Referrals get 30 days Premium free. You earn 25% only on the next 12 paid months — nothing if they cancel after the free month. Individual subscriber details are never shown."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-md border-border text-xs"
            onClick={() => void portal.refetch()}
            disabled={portal.isRefreshing}
          >
            {portal.isRefreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Refresh
          </Button>
        }
      >
        <div className="flex flex-wrap gap-1.5 pt-1">
          <Pill tone={data.status === 'active' ? 'emerald' : data.status === 'ended' ? 'amber' : 'destructive'}>
            {data.status}
          </Pill>
          <Pill tone="muted">{Math.round(data.commissionRate * 100)}% commission</Pill>
          <Pill tone="muted">{data.holdDays}-day hold</Pill>
          <Pill tone="muted">Min {money(data.payoutMinimumGbp)}</Pill>
        </div>
      </StudioPageHeader>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <StatTile key={t.label} tile={t} />
        ))}
      </div>

      <StudioPanel
        title="Payout status"
        description={data.rollover.message}
        icon={Banknote}
        action={
          <Pill tone={data.rollover.willPayout ? 'emerald' : 'amber'}>
            {data.rollover.willPayout ? 'Ready for payout' : 'Rolling over'}
          </Pill>
        }
      >
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <MiniStat label="Payable" value={money(data.rollover.payableGbp)} tone="emerald" />
          <MiniStat label="Still in hold" value={money(data.rollover.heldGbp)} tone="amber" />
          <MiniStat label="Minimum to pay" value={money(data.rollover.minimumGbp)} />
          {!data.rollover.willPayout && data.rollover.needsMoreGbp > 0 ? (
            <MiniStat
              label="Needed for minimum"
              value={money(data.rollover.needsMoreGbp)}
              tone="amber"
            />
          ) : (
            <MiniStat
              label="Threshold"
              value={data.rollover.willPayout ? 'Met' : 'Pending'}
              tone={data.rollover.willPayout ? 'emerald' : 'muted'}
            />
          )}
        </div>
      </StudioPanel>

      {activeCodes.length > 0 ? (
        <StudioPanel
          title="Your signup codes"
          description="Share these links. New signups get 30 days Premium free. Commission starts only when they become a paying subscriber."
          icon={Link2}
        >
          <div className="divide-y divide-border">
            {activeCodes.map((c) => (
              <div key={c.code} className="flex items-center justify-between gap-3 px-4 py-3">
                <code className="font-mono text-sm font-medium text-foreground">{c.code}</code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 rounded-md border-border text-xs"
                  onClick={() => void copyLink(c.code)}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy link
                </Button>
              </div>
            ))}
          </div>
        </StudioPanel>
      ) : null}

      <StudioPanel
        title="Monthly summary"
        description="Months where your code was used. Accrued amounts may still be in the hold window."
        icon={Users}
      >
        {data.months.length === 0 ? (
          <StudioEmpty>No code signups yet.</StudioEmpty>
        ) : (
          <div className={studioTable.wrap}>
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className={studioTable.headRow}>
                  <th className={`${studioTable.head} px-4 text-left`}>Month</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Signups</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Commission accrued</th>
                </tr>
              </thead>
              <tbody>
                {data.months.map((m) => (
                  <tr key={m.month} className={studioTable.row}>
                    <td className={`${studioTable.cell} px-4`}>{m.label}</td>
                    <td className={`${studioTable.cell} px-4 text-right tabular-nums`}>{m.signups}</td>
                    <td className={`${studioTable.cell} px-4 text-right font-mono tabular-nums`}>
                      {money(m.accruedGbp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StudioPanel>

      <StudioPanel
        title="Payout history"
        description="Totals only — statement emails include the detailed proof when SeaJourney pays you."
        icon={Banknote}
      >
        {data.recentPayouts.length === 0 ? (
          <StudioEmpty>No payouts yet.</StudioEmpty>
        ) : (
          <div className={studioTable.wrap}>
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className={studioTable.headRow}>
                  <th className={`${studioTable.head} px-4 text-left`}>Period</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Amount</th>
                  <th className={`${studioTable.head} px-4 text-left`}>Status</th>
                  <th className={`${studioTable.head} px-4 text-left`}>Date</th>
                </tr>
              </thead>
              <tbody>
                {data.recentPayouts.map((p, i) => (
                  <tr key={`${p.periodLabel}-${p.createdAt}-${i}`} className={studioTable.row}>
                    <td className={`${studioTable.cell} px-4`}>{p.periodLabel}</td>
                    <td className={`${studioTable.cell} px-4 text-right font-mono font-medium tabular-nums`}>
                      {money(p.amountGbp)}
                    </td>
                    <td className={`${studioTable.cell} px-4`}>
                      <Pill tone="muted">{p.status}</Pill>
                    </td>
                    <td className={`${studioTable.cell} px-4 text-xs tabular-nums text-muted-foreground`}>
                      {format(parseISO(p.sentAt || p.createdAt), 'd MMM yyyy')}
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
'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Loader2, Radio, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import type { AisMonitorConsumer, AisMonitorConsumers } from '@/lib/ais/monitor/types';
import { cn } from '@/lib/utils';
import { useSupabase } from '@/supabase';

import { StateBadge } from './badges';
import { fmtRelative, fmtShortTime, humanizeToken } from './format';
import { Pill, StatusDot, StudioEmpty, StudioPanel, studioTable } from './studio';

const RELATIONSHIP_LABEL: Record<AisMonitorConsumer['relationship'], string> = {
  vessel_manager: 'Manager',
  assigned_crew: 'Crew',
  former_crew: 'Former',
};

function canResumeCrewAis(c: AisMonitorConsumer): boolean {
  if (c.relationship !== 'assigned_crew') return false;
  if (c.usage !== 'crew_live_tracking') return false;
  if (c.receiving) return false;
  return (
    c.reason === 'On leave' ||
    c.reason === 'Live AIS tracking turned off' ||
    !!c.lastSampleAt
  );
}

function accountLabel(c: AisMonitorConsumer): string {
  return c.name ?? c.email ?? 'Unnamed account';
}

function accountMeta(c: AisMonitorConsumer): string {
  return [RELATIONSHIP_LABEL[c.relationship], c.subscriptionTier ? humanizeToken(c.subscriptionTier) : null]
    .filter(Boolean)
    .join(' · ');
}

function resolveState(
  c: AisMonitorConsumer,
  showFetchUsage: boolean,
  fetchState?: string | null,
): string | null {
  if (showFetchUsage && c.usedThisFetch) {
    return fetchState ?? c.lastSampleState ?? c.dailyState;
  }
  return c.dailyState ?? c.lastSampleState;
}

function useResumeAis(
  c: AisMonitorConsumer,
  vesselId: string,
  onResumed?: () => void,
) {
  const { supabase } = useSupabase();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const showResume = !!vesselId && canResumeCrewAis(c);

  const resume = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch('/api/admin/ais-crew-resume', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
        body: JSON.stringify({
          userId: c.userId,
          vesselId,
          reEnableTracking: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error || `Resume failed (${res.status})`);
      }
      const leaveBits = body.leaveForce
        ? [
            body.leaveForce.periodsClosed
              ? `${body.leaveForce.periodsClosed} leave period(s) closed`
              : null,
            body.leaveForce.periodsDeleted
              ? `${body.leaveForce.periodsDeleted} future leave deleted`
              : null,
            body.leaveForce.logsCleared
              ? `${body.leaveForce.logsCleared} on-leave day(s) cleared`
              : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : '';
      if (body.aligned && body.aligned.ok === false && !body.todayState) {
        throw new Error(
          body.aligned.reason ||
            'Leave cleared, but no shared vessel AIS state was available for today.',
        );
      }
      const alignedState =
        body.aligned?.state ||
        body.sync?.aggregatedState ||
        body.todayState ||
        null;
      toast({
        title: 'AIS tracking resumed',
        description: [
          alignedState
            ? `Today → ${alignedState}${
                body.aligned?.source ? ` (${body.aligned.source})` : ''
              }`
            : 'Back on AIS sea-service',
          body.aligned?.samplesSeeded
            ? `${body.aligned.samplesSeeded} vessel samples seeded`
            : null,
          leaveBits || null,
        ]
          .filter(Boolean)
          .join(' · '),
      });
      onResumed?.();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not resume AIS',
        description: err instanceof Error ? err.message : 'Request failed',
      });
    } finally {
      setBusy(false);
    }
  };

  return { busy, showResume, resume };
}

function TrackingCell({
  c,
  showFetchUsage,
}: {
  c: AisMonitorConsumer;
  showFetchUsage: boolean;
}) {
  if (showFetchUsage) {
    return (
      <StatusDot tone={c.usedThisFetch ? 'emerald' : 'muted'}>
        <span className={c.usedThisFetch ? 'text-foreground' : 'text-muted-foreground'}>
          {c.usedThisFetch ? 'Used' : 'Not used'}
        </span>
      </StatusDot>
    );
  }

  return (
    <div className="space-y-0.5">
      <StatusDot tone={c.receiving ? 'emerald' : 'muted'}>
        <span className={c.receiving ? 'text-foreground' : 'text-muted-foreground'}>
          {c.receiving ? 'Tracking' : 'Paused'}
        </span>
      </StatusDot>
      {!c.receiving && c.reason ? (
        <p className="text-[11px] text-muted-foreground">{c.reason}</p>
      ) : null}
    </div>
  );
}

function AccountCell({ c }: { c: AisMonitorConsumer }) {
  return (
    <div className="min-w-0">
      <Link
        href={`/dashboard/users/${c.userId}`}
        className="inline-flex max-w-full items-center gap-1 truncate text-sm text-foreground hover:underline"
      >
        {accountLabel(c)}
        <ArrowUpRight className="h-3 w-3 shrink-0 text-muted-foreground" />
      </Link>
      <p className="truncate text-[11px] text-muted-foreground">{accountMeta(c)}</p>
    </div>
  );
}

function ResumeButton({
  busy,
  onClick,
}: {
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-7 text-[11px]"
      disabled={busy}
      onClick={onClick}
    >
      {busy ? (
        <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />
      ) : (
        <Radio className="mr-1.5 h-3 w-3" />
      )}
      Back onboard
    </Button>
  );
}

type RowProps = {
  c: AisMonitorConsumer;
  vesselId: string;
  showFetchUsage: boolean;
  fetchState?: string | null;
  onResumed?: () => void;
};

function ConsumerMobileRow(props: RowProps) {
  const { c, vesselId, showFetchUsage, fetchState, onResumed } = props;
  const { busy, showResume, resume } = useResumeAis(c, vesselId, onResumed);
  const state = resolveState(c, showFetchUsage, fetchState);

  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 space-y-2">
        <AccountCell c={c} />
        <TrackingCell c={c} showFetchUsage={showFetchUsage} />
        {showResume ? <ResumeButton busy={busy} onClick={() => void resume()} /> : null}
      </div>
      <div className="shrink-0 space-y-1 text-right">
        <StateBadge state={state} />
        <p className="font-mono text-[11px] text-muted-foreground" title={c.lastSampleAt ?? undefined}>
          {c.lastSampleAt ? fmtRelative(c.lastSampleAt) : '—'}
        </p>
      </div>
    </li>
  );
}

function ConsumerDesktopRow(props: RowProps) {
  const { c, vesselId, showFetchUsage, fetchState, onResumed } = props;
  const { busy, showResume, resume } = useResumeAis(c, vesselId, onResumed);
  const state = resolveState(c, showFetchUsage, fetchState);

  return (
    <TableRow className={studioTable.row}>
      <TableCell className={cn(studioTable.cell, 'min-w-[160px]')}>
        <AccountCell c={c} />
      </TableCell>
      <TableCell className={studioTable.cell}>
        <TrackingCell c={c} showFetchUsage={showFetchUsage} />
      </TableCell>
      <TableCell className={studioTable.cell}>
        <StateBadge state={state} />
      </TableCell>
      <TableCell className={cn(studioTable.cell, 'hidden sm:table-cell')}>
        <span className="font-mono text-[11px] text-muted-foreground" title={c.lastSampleAt ?? undefined}>
          {c.lastSampleAt ? fmtRelative(c.lastSampleAt) : '—'}
        </span>
      </TableCell>
      <TableCell className={cn(studioTable.cell, 'text-right')}>
        {showResume ? <ResumeButton busy={busy} onClick={() => void resume()} /> : null}
      </TableCell>
    </TableRow>
  );
}

/** Accounts using a vessel's central AIS data (and, for a single fetch, who used it). */
export function ConsumersPanel({
  consumers,
  vesselId,
  fetchState,
  onResumed,
  className,
}: {
  consumers: AisMonitorConsumers | null | undefined;
  /** Required for Resume AIS (vessel detail). Optional on fetch sheets. */
  vesselId?: string | null;
  /** Observation state for this fetch — shown on accounts that used it. */
  fetchState?: string | null;
  onResumed?: () => void;
  className?: string;
}) {
  const perFetch = !!consumers?.fetchWindow;
  const w = consumers?.fetchWindow;
  const resolvedVesselId = vesselId || consumers?.vesselId || null;
  const description =
    perFetch && w
      ? `Samples ${fmtShortTime(w.from)} – ${fmtShortTime(w.to)} attributed to this request.`
      : 'Accounts linked to this vessel’s AIS feed.';

  const rowProps = (c: AisMonitorConsumer): RowProps => ({
    c,
    vesselId: resolvedVesselId ?? '',
    showFetchUsage: perFetch,
    fetchState,
    onResumed: resolvedVesselId ? onResumed : undefined,
  });

  return (
    <StudioPanel
      title="Data consumers"
      icon={Users}
      description={description}
      className={className}
      action={
        consumers ? (
          <Pill tone={consumers.receivingCount ? 'sky' : 'muted'} mono>
            {perFetch
              ? `${consumers.usedThisFetchCount ?? 0} used · ${consumers.receivingCount} tracking`
              : `${consumers.receivingCount} tracking`}
          </Pill>
        ) : null
      }
    >
      {!consumers ? (
        <StudioEmpty>Request is not attributed to a vessel.</StudioEmpty>
      ) : consumers.accounts.length === 0 ? (
        <StudioEmpty>No manager or crew linked to this vessel.</StudioEmpty>
      ) : (
        <>
          <ul className="divide-y divide-border bg-background md:hidden">
            {consumers.accounts.map((c) => (
              <ConsumerMobileRow key={c.userId} {...rowProps(c)} />
            ))}
          </ul>

          <div className={cn(studioTable.wrap, 'hidden md:block')}>
            <Table>
              <TableHeader>
                <TableRow className={studioTable.headRow}>
                  <TableHead className={studioTable.head}>Account</TableHead>
                  <TableHead className={studioTable.head}>
                    {perFetch ? 'Fetch' : 'Status'}
                  </TableHead>
                  <TableHead className={studioTable.head}>State</TableHead>
                  <TableHead className={cn(studioTable.head, 'hidden sm:table-cell')}>
                    Last sample
                  </TableHead>
                  <TableHead className={cn(studioTable.head, 'w-[1%] text-right')} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {consumers.accounts.map((c) => (
                  <ConsumerDesktopRow key={c.userId} {...rowProps(c)} />
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </StudioPanel>
  );
}

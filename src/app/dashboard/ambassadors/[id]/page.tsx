'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { format, parseISO } from 'date-fns';
import {
  Banknote,
  ChevronDown,
  Copy,
  Handshake,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Ban,
  StopCircle,
  Search,
  Unlink,
  Users,
} from 'lucide-react';

import { useAdminGate, useAdminMonitorQuery } from '@/components/admin/ais-monitor/hooks';
import {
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useSupabase } from '@/supabase';

type UserSearchHit = {
  id: string;
  email: string;
  name: string;
  role: string | null;
};

function money(n: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 2,
  }).format(n);
}

function ledgerTone(status: string): 'emerald' | 'amber' | 'destructive' | 'muted' | 'default' {
  if (status === 'payable' || status === 'paid') return 'emerald';
  if (status === 'held') return 'amber';
  if (status === 'clawed_back' || status === 'forfeited') return 'destructive';
  return 'muted';
}

function payoutTone(status: string): 'emerald' | 'amber' | 'muted' {
  if (status === 'sent') return 'emerald';
  if (status === 'pending') return 'amber';
  return 'muted';
}

type DetailResponse = {
  ambassador: {
    id: string;
    name: string;
    email: string;
    userId: string | null;
    status: string;
    paymentNotes: string | null;
    forfeitReason: string | null;
    commissionRate: number;
    payoutMinimumGbp: number;
    holdDays: number;
    attributionWindowDays: number;
    maxPaidMonths: number;
  };
  balances: {
    heldGbp: number;
    payableGbp: number;
    lifetimePaidGbp: number;
  };
  codes: Array<{
    id: string;
    code: string;
    isActive: boolean;
    redemptionCount: number;
    rewardDays: number;
  }>;
  funnel: {
    attributed: number;
    inTrial: number;
    convertedPaid: number;
    mtdSignups: number;
  };
  attributions: Array<{
    id: string;
    userId: string;
    email: string | null;
    name: string;
    code: string | null;
    attributedAt: string;
    commissionEligible: boolean;
    hasStripeSub: boolean;
    subscriptionStatus: string | null;
  }>;
  events: Array<{
    id: string;
    stripeInvoiceId: string;
    grossGbp: number;
    commissionGbp: number;
    paidMonthIndex: number;
    status: string;
    invoicePaidAt: string;
    holdUntil: string;
  }>;
  payouts: Array<{
    id: string;
    periodLabel: string;
    amountGbp: number;
    status: string;
    proofSentAt: string | null;
    sentAt: string | null;
    createdAt: string;
  }>;
};

export default function AmbassadorDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const { isAdmin, isChecking } = useAdminGate();
  const { supabase } = useSupabase();
  const { toast } = useToast();
  const [codeOpen, setCodeOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [forfeitOpen, setForfeitOpen] = useState(false);
  const [forfeitReason, setForfeitReason] = useState('');
  const [linkOpen, setLinkOpen] = useState(false);
  const [userQuery, setUserQuery] = useState('');
  const [userHits, setUserHits] = useState<UserSearchHit[]>([]);
  const [userSearching, setUserSearching] = useState(false);
  const [expandedCodes, setExpandedCodes] = useState<Record<string, boolean>>({});

  const detail = useAdminMonitorQuery<DetailResponse>(
    id ? `/api/admin/ambassadors/${id}` : null,
    { enabled: isAdmin && !!id, pollMs: null },
  );

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      return fetch(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          ...(init?.headers || {}),
        },
      });
    },
    [supabase],
  );

  useEffect(() => {
    if (!linkOpen) return;
    const q = userQuery.trim();
    if (q.length < 2) {
      setUserHits([]);
      return;
    }
    let cancelled = false;
    setUserSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await authFetch(`/api/admin/email/users?q=${encodeURIComponent(q)}`);
        const body = (await res.json()) as { users?: UserSearchHit[] };
        if (!cancelled) setUserHits(body.users || []);
      } catch {
        if (!cancelled) setUserHits([]);
      } finally {
        if (!cancelled) setUserSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [userQuery, linkOpen, authFetch]);

  const patch = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/admin/ambassadors/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({ title: 'Action failed', description: json.error, variant: 'destructive' });
        return false;
      }
      void detail.refetch();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const payoutAction = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await authFetch('/api/admin/ambassadors/payouts', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({ title: 'Payout action failed', description: json.error, variant: 'destructive' });
        return;
      }
      toast({ title: 'Done' });
      void detail.refetch();
    } finally {
      setBusy(false);
    }
  };

  const copySignupLink = async (code: string) => {
    const url = `${window.location.origin}/signup?code=${encodeURIComponent(code)}`;
    await navigator.clipboard.writeText(url);
    toast({ title: 'Signup link copied' });
  };

  if (isChecking || (detail.isLoading && !detail.data)) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-8 w-64" />
        <StatTileSkeletonGrid count={8} />
      </div>
    );
  }
  if (!isAdmin) return null;
  if (!detail.data) {
    return detail.error ? <StudioError message={detail.error} /> : null;
  }

  const { ambassador: a, balances, codes, funnel, attributions, events, payouts } = detail.data;

  const knownCodes = new Set(codes.map((c) => c.code));
  const signupsByCode = [
    ...codes.map((c) => ({
      key: c.id,
      code: c.code,
      isActive: c.isActive,
      redemptionCount: c.redemptionCount,
      codeRow: c,
      users: attributions.filter((row) => row.code === c.code),
    })),
    ...(() => {
      const orphanUsers = attributions.filter((row) => !row.code || !knownCodes.has(row.code));
      if (orphanUsers.length === 0) return [];
      return [
        {
          key: '__other__',
          code: 'Other / unknown',
          isActive: false,
          redemptionCount: orphanUsers.length,
          codeRow: null as (typeof codes)[number] | null,
          users: orphanUsers,
        },
      ];
    })(),
  ];

  const tiles: StatTileData[] = [
    { label: 'Attributed', value: funnel.attributed, icon: Users },
    { label: 'In trial', value: funnel.inTrial, tone: 'sky' },
    { label: 'Converted paid', value: funnel.convertedPaid, tone: 'emerald' },
    { label: 'MTD signups', value: funnel.mtdSignups, tone: 'sky' },
    { label: 'Held', value: money(balances.heldGbp), tone: 'amber', hint: `${a.holdDays}-day refund window` },
    { label: 'Payable', value: money(balances.payableGbp), tone: 'emerald' },
    { label: 'Lifetime paid', value: money(balances.lifetimePaidGbp), icon: Banknote, tone: 'muted' },
    {
      label: 'Payout ready',
      value: balances.payableGbp >= a.payoutMinimumGbp ? 'Yes' : 'Rollover',
      tone: balances.payableGbp >= a.payoutMinimumGbp ? 'emerald' : 'amber',
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <StudioPageHeader
        icon={Handshake}
        crumbs={[
          <Link key="list" href="/dashboard/ambassadors" className="hover:text-foreground">
            Ambassadors
          </Link>,
          a.name,
        ]}
        title={a.name}
        description={
          <>
            {a.email}
            {a.paymentNotes ? ` · ${a.paymentNotes}` : ''}
            {a.forfeitReason ? (
              <span className="mt-1 block text-destructive">Forfeit: {a.forfeitReason}</span>
            ) : null}
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-md border-border text-xs"
              onClick={() => void detail.refetch()}
              disabled={detail.isRefreshing || busy}
            >
              {detail.isRefreshing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh
            </Button>
            {a.status === 'active' ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 rounded-md border-border text-xs"
                  disabled={busy}
                  onClick={() => void patch({ action: 'end' })}
                >
                  <StopCircle className="h-3.5 w-3.5" />
                  End agreement
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="h-8 gap-1.5 rounded-md text-xs"
                  disabled={busy}
                  onClick={() => setForfeitOpen(true)}
                >
                  <Ban className="h-3.5 w-3.5" />
                  Forfeit
                </Button>
              </>
            ) : null}
          </>
        }
      >
        <div className="flex flex-wrap gap-1.5 pt-1">
          <Pill
            tone={
              a.status === 'active' ? 'emerald' : a.status === 'ended' ? 'amber' : 'destructive'
            }
          >
            {a.status}
          </Pill>
          <Pill tone={a.userId ? 'emerald' : 'amber'}>
            {a.userId ? 'Account linked' : 'Email only — not linked'}
          </Pill>
          <Pill tone="muted">{Math.round(a.commissionRate * 100)}% commission</Pill>
          <Pill tone="muted">Min {money(a.payoutMinimumGbp)}</Pill>
          <Pill tone="muted">{a.holdDays}d hold</Pill>
          <Pill tone="muted">{a.attributionWindowDays}d attribution</Pill>
          <Pill tone="muted">{a.maxPaidMonths} paid months</Pill>
        </div>
      </StudioPageHeader>

      {detail.error ? <StudioError message={detail.error} /> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <StatTile key={t.label} tile={t} />
        ))}
      </div>

      <StudioPanel
        title="SeaJourney account"
        description="Linking unlocks their Ambassador portal and blocks self-referral. Manual-email ambassadors also auto-link when they sign up with the same email."
        icon={Link2}
        action={
          a.userId ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" className="h-8 rounded-md border-border text-xs" asChild>
                <Link href={`/dashboard/users/${a.userId}`}>Open user</Link>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 rounded-md border-border text-xs"
                disabled={busy}
                onClick={async () => {
                  const ok = await patch({ action: 'unlink_user' });
                  if (ok) toast({ title: 'Account unlinked' });
                }}
              >
                <Unlink className="h-3.5 w-3.5" />
                Unlink
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 rounded-md text-xs"
              onClick={() => {
                setUserQuery(a.email || '');
                setLinkOpen(true);
              }}
            >
              <Link2 className="h-3.5 w-3.5" />
              Link account
            </Button>
          )
        }
      >
        <div className="px-4 py-3 text-sm text-muted-foreground">
          {a.userId ? (
            <p>
              Linked user id:{' '}
              <span className="font-mono text-foreground">{a.userId}</span>
            </p>
          ) : (
            <p>
              Not linked yet. When they create an account with{' '}
              <span className="font-medium text-foreground">{a.email}</span>, it will attach
              automatically — or link an existing user now.
            </p>
          )}
        </div>
      </StudioPanel>

      <StudioPanel
        title="Codes & signups"
        description="Expand a code to see who signed up with it. Promo grants 30 days Premium free; commission starts on later paid invoices."
        icon={Handshake}
        action={
          <div className="flex flex-wrap gap-2">
            {signupsByCode.some((g) => g.users.length > 0) ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 rounded-md border-border text-xs"
                onClick={() => {
                  const withUsers = signupsByCode.filter((g) => g.users.length > 0);
                  const allOpen = withUsers.every((g) => expandedCodes[g.key]);
                  const next: Record<string, boolean> = {};
                  for (const g of withUsers) next[g.key] = !allOpen;
                  setExpandedCodes(next);
                }}
              >
                {signupsByCode.filter((g) => g.users.length > 0).every((g) => expandedCodes[g.key])
                  ? 'Collapse all'
                  : 'Expand all'}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 rounded-md text-xs"
              onClick={() => setCodeOpen(true)}
              disabled={a.status === 'forfeited'}
            >
              <Plus className="h-3.5 w-3.5" />
              Add code
            </Button>
          </div>
        }
      >
        {signupsByCode.length === 0 ? (
          <StudioEmpty>No codes yet.</StudioEmpty>
        ) : (
          <div className="divide-y divide-border">
            {signupsByCode.map((group) => {
              const open = Boolean(expandedCodes[group.key]);
              const converted = group.users.filter((u) => u.commissionEligible).length;
              return (
                <Collapsible
                  key={group.key}
                  open={open}
                  onOpenChange={(next) =>
                    setExpandedCodes((prev) => ({ ...prev, [group.key]: next }))
                  }
                >
                  <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <CollapsibleTrigger asChild>
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ChevronDown
                          className={cn(
                            'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200',
                            open && 'rotate-180',
                          )}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                'font-mono text-sm font-medium',
                                group.codeRow ? 'text-foreground' : 'text-muted-foreground',
                              )}
                            >
                              {group.code}
                            </span>
                            {group.codeRow ? (
                              <Pill tone={group.isActive ? 'emerald' : 'muted'}>
                                {group.isActive ? 'Active' : 'Inactive'}
                              </Pill>
                            ) : null}
                            <Pill tone="muted">
                              {group.users.length} signup{group.users.length === 1 ? '' : 's'}
                            </Pill>
                            {converted > 0 ? (
                              <Pill tone="emerald">{converted} converted</Pill>
                            ) : null}
                          </div>
                        </div>
                      </button>
                    </CollapsibleTrigger>

                    {group.codeRow ? (
                      <div className="flex shrink-0 items-center gap-1 pl-6 sm:pl-0">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 rounded-md"
                          onClick={() => void copySignupLink(group.code)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 rounded-md border-border text-xs"
                          disabled={busy || a.status === 'forfeited'}
                          onClick={() =>
                            void patch({
                              action: 'toggle_code',
                              codeId: group.codeRow!.id,
                              isActive: !group.isActive,
                            })
                          }
                        >
                          {group.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      </div>
                    ) : null}
                  </div>

                  <CollapsibleContent>
                    <div className="border-t border-border bg-muted/20 px-4 pb-3 pt-1">
                      {group.users.length === 0 ? (
                        <p className="py-3 text-xs text-muted-foreground">
                          No signups with this code yet.
                        </p>
                      ) : (
                        <div className={studioTable.wrap}>
                          <table className="w-full min-w-[560px] text-sm">
                            <thead>
                              <tr className={studioTable.headRow}>
                                <th className={`${studioTable.head} px-3 text-left`}>User</th>
                                <th className={`${studioTable.head} px-3 text-left`}>Attributed</th>
                                <th className={`${studioTable.head} px-3 text-left`}>Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {group.users.map((row) => (
                                <tr key={row.id} className={studioTable.row}>
                                  <td className={`${studioTable.cell} px-3`}>
                                    <Link
                                      href={`/dashboard/users/${row.userId}`}
                                      className="font-medium text-foreground hover:underline"
                                    >
                                      {row.name}
                                    </Link>
                                    <div className="text-[11px] text-muted-foreground">
                                      {row.email}
                                    </div>
                                  </td>
                                  <td
                                    className={`${studioTable.cell} px-3 text-xs tabular-nums text-muted-foreground`}
                                  >
                                    {format(parseISO(row.attributedAt), 'd MMM yyyy HH:mm')}
                                  </td>
                                  <td className={`${studioTable.cell} px-3`}>
                                    {row.commissionEligible ? (
                                      <Pill tone="emerald">Paying / converted</Pill>
                                    ) : row.hasStripeSub ? (
                                      <span className="text-xs text-muted-foreground">
                                        Stripe (outside window?)
                                      </span>
                                    ) : (
                                      <span className="text-xs text-muted-foreground">
                                        {row.subscriptionStatus || 'trial'}
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              );
            })}
          </div>
        )}
      </StudioPanel>

      <StudioPanel
        title="Commission ledger"
        description="held → payable after hold → paid when included in a payout"
        icon={Banknote}
      >
        {events.length === 0 ? (
          <StudioEmpty>No commission events yet.</StudioEmpty>
        ) : (
          <div className={studioTable.wrap}>
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className={studioTable.headRow}>
                  <th className={`${studioTable.head} px-4 text-left`}>Invoice</th>
                  <th className={`${studioTable.head} px-4 text-left`}>Paid</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Gross</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Commission</th>
                  <th className={`${studioTable.head} px-4 text-center`}>Month #</th>
                  <th className={`${studioTable.head} px-4 text-left`}>Status</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className={studioTable.row}>
                    <td className={`${studioTable.cell} max-w-[140px] truncate px-4 font-mono text-[11px]`}>
                      {e.stripeInvoiceId}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-xs tabular-nums text-muted-foreground`}>
                      {format(parseISO(e.invoicePaidAt), 'd MMM yyyy')}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-right font-mono tabular-nums`}>
                      {money(e.grossGbp)}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-right font-mono font-medium tabular-nums`}>
                      {money(e.commissionGbp)}
                    </td>
                    <td className={`${studioTable.cell} px-4 text-center tabular-nums`}>
                      {e.paidMonthIndex}
                    </td>
                    <td className={`${studioTable.cell} px-4`}>
                      <Pill tone={ledgerTone(e.status)}>{e.status.replace('_', ' ')}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StudioPanel>

      <StudioPanel
        title="Payouts"
        description={`Generate attaches payable lines when balance ≥ ${money(a.payoutMinimumGbp)}. Then send proof and mark sent after you pay.`}
        icon={Banknote}
        action={
          <Button
            type="button"
            size="sm"
            className="h-8 rounded-md text-xs"
            disabled={busy || a.status === 'forfeited'}
            onClick={() => void payoutAction({ action: 'generate', ambassadorId: a.id })}
          >
            Generate payout
          </Button>
        }
      >
        {payouts.length === 0 ? (
          <StudioEmpty>No payouts generated yet.</StudioEmpty>
        ) : (
          <div className={studioTable.wrap}>
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className={studioTable.headRow}>
                  <th className={`${studioTable.head} px-4 text-left`}>Period</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Amount</th>
                  <th className={`${studioTable.head} px-4 text-left`}>Status</th>
                  <th className={`${studioTable.head} px-4 text-left`}>Proof</th>
                  <th className={`${studioTable.head} px-4 text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {payouts.map((p) => (
                  <tr key={p.id} className={studioTable.row}>
                    <td className={`${studioTable.cell} px-4`}>{p.periodLabel}</td>
                    <td className={`${studioTable.cell} px-4 text-right font-mono font-medium tabular-nums`}>
                      {money(p.amountGbp)}
                    </td>
                    <td className={`${studioTable.cell} px-4`}>
                      <Pill tone={payoutTone(p.status)}>{p.status}</Pill>
                    </td>
                    <td className={`${studioTable.cell} px-4 text-xs text-muted-foreground`}>
                      {p.proofSentAt
                        ? `Sent ${format(parseISO(p.proofSentAt), 'd MMM yyyy')}`
                        : 'Not sent'}
                    </td>
                    <td className={`${studioTable.cell} px-4`}>
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1 rounded-md border-border text-xs"
                          disabled={busy}
                          onClick={() => void payoutAction({ action: 'send_proof', payoutId: p.id })}
                        >
                          <Send className="h-3.5 w-3.5" />
                          Proof
                        </Button>
                        {p.status === 'pending' ? (
                          <Button
                            type="button"
                            size="sm"
                            className="h-8 rounded-md text-xs"
                            disabled={busy}
                            onClick={() => void payoutAction({ action: 'mark_sent', payoutId: p.id })}
                          >
                            Mark paid
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StudioPanel>

      <Dialog open={codeOpen} onOpenChange={setCodeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add code</DialogTitle>
            <DialogDescription>Letters, numbers, and hyphens. 3–32 characters.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5 py-2">
            <Label htmlFor="new-code">Code</Label>
            <Input
              id="new-code"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value.toUpperCase())}
              placeholder="JANE25"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCodeOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || !newCode.trim()}
              onClick={async () => {
                const ok = await patch({ action: 'add_code', code: newCode });
                if (ok) {
                  setCodeOpen(false);
                  setNewCode('');
                  toast({ title: 'Code added' });
                }
              }}
            >
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={linkOpen}
        onOpenChange={(open) => {
          setLinkOpen(open);
          if (!open) {
            setUserQuery('');
            setUserHits([]);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link SeaJourney account</DialogTitle>
            <DialogDescription>
              Search for the user who should see the Ambassador portal for {a.name}.
            </DialogDescription>
          </DialogHeader>
          <div className="relative py-2">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="Search by email or name…"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
              autoComplete="off"
            />
            {userSearching ? (
              <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />
            ) : null}
            {userHits.length > 0 ? (
              <div className="mt-2 max-h-56 overflow-auto rounded-md border border-border">
                {userHits.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    className="flex w-full flex-col items-start gap-0.5 border-b border-border px-3 py-2 text-left text-sm last:border-0 hover:bg-muted/60"
                    disabled={busy}
                    onClick={async () => {
                      const ok = await patch({ action: 'link_user', userId: u.id });
                      if (ok) {
                        setLinkOpen(false);
                        toast({ title: 'Account linked', description: u.email });
                      }
                    }}
                  >
                    <span className="font-medium">{u.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {u.email}
                      {u.role ? ` · ${u.role}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setLinkOpen(false)}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={forfeitOpen} onOpenChange={setForfeitOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Forfeit unpaid commission</DialogTitle>
            <DialogDescription>
              Use for competitor promotion or fraud. Deactivates codes, freezes held/payable balance, and stops new accruals.
              Already-paid payouts are unchanged.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5 py-2">
            <Label htmlFor="forfeit-reason">Reason</Label>
            <Input
              id="forfeit-reason"
              value={forfeitReason}
              onChange={(e) => setForfeitReason(e.target.value)}
              placeholder="Promoted competing platform"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setForfeitOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy || !forfeitReason.trim()}
              onClick={async () => {
                const ok = await patch({ action: 'forfeit', forfeitReason });
                if (ok) {
                  setForfeitOpen(false);
                  toast({ title: 'Ambassador forfeited' });
                }
              }}
            >
              Confirm forfeit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

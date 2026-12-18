'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { format, parseISO } from 'date-fns';
import {
  Loader2,
  Plus,
  RefreshCw,
  Handshake,
  Search,
  X,
  Link2,
} from 'lucide-react';

import { useAdminGate, useAdminMonitorQuery } from '@/components/admin/ais-monitor/hooks';
import {
  Pill,
  SegmentedControl,
  StudioEmpty,
  StudioError,
  StudioPageHeader,
  StudioPanel,
  studioTable,
} from '@/components/admin/ais-monitor/studio';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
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
import type { AmbassadorListItem } from '@/lib/ambassador/types';
import { useSupabase } from '@/supabase';
import { cn } from '@/lib/utils';

type ContactMode = 'existing' | 'manual';

type UserSearchHit = {
  id: string;
  email: string;
  name: string;
  role: string | null;
};

const EMPTY_FORM = {
  name: '',
  email: '',
  userId: null as string | null,
  code: '',
  paymentNotes: '',
  notes: '',
};

function money(n: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 2,
  }).format(n);
}

function statusPill(status: string) {
  const tone =
    status === 'active' ? 'emerald' : status === 'ended' ? 'amber' : 'destructive';
  return <Pill tone={tone}>{status}</Pill>;
}

export default function AmbassadorsAdminPage() {
  const { isAdmin, isChecking } = useAdminGate();
  const { supabase } = useSupabase();
  const { toast } = useToast();
  const [tab, setTab] = useState<'ambassadors' | 'signups'>('ambassadors');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [contactMode, setContactMode] = useState<ContactMode>('existing');
  const [userQuery, setUserQuery] = useState('');
  const [userHits, setUserHits] = useState<UserSearchHit[]>([]);
  const [userSearching, setUserSearching] = useState(false);
  const [selectedUserLabel, setSelectedUserLabel] = useState<string | null>(null);
  const [attrQ, setAttrQ] = useState('');
  const [linkTarget, setLinkTarget] = useState<AmbassadorListItem | null>(null);
  const [linkQuery, setLinkQuery] = useState('');
  const [linkHits, setLinkHits] = useState<UserSearchHit[]>([]);
  const [linkSearching, setLinkSearching] = useState(false);
  const [linking, setLinking] = useState(false);

  const list = useAdminMonitorQuery<{ ambassadors: AmbassadorListItem[]; error?: string; hint?: string }>(
    '/api/admin/ambassadors',
    { enabled: isAdmin, pollMs: null },
  );

  const attributions = useAdminMonitorQuery<{
    attributions: Array<{
      id: string;
      email: string | null;
      name: string;
      ambassadorName: string;
      code: string | null;
      attributedAt: string;
      commissionEligible: boolean;
    }>;
  }>(
    tab === 'signups'
      ? `/api/admin/ambassadors?attributions=1${attrQ ? `&q=${encodeURIComponent(attrQ)}` : ''}`
      : null,
    { enabled: isAdmin && tab === 'signups', pollMs: null },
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

  const resetCreateForm = () => {
    setForm(EMPTY_FORM);
    setContactMode('existing');
    setUserQuery('');
    setUserHits([]);
    setSelectedUserLabel(null);
  };

  const selectExistingUser = (user: UserSearchHit) => {
    setForm((f) => ({
      ...f,
      userId: user.id,
      email: user.email,
      name: f.name.trim() ? f.name : user.name,
    }));
    setSelectedUserLabel(`${user.name} · ${user.email}`);
    setUserQuery('');
    setUserHits([]);
  };

  const clearSelectedUser = () => {
    setForm((f) => ({ ...f, userId: null, email: '' }));
    setSelectedUserLabel(null);
  };

  useEffect(() => {
    if (!createOpen || contactMode !== 'existing') return;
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
  }, [userQuery, createOpen, contactMode, authFetch]);

  useEffect(() => {
    if (!linkTarget) return;
    const q = linkQuery.trim();
    if (q.length < 2) {
      setLinkHits([]);
      return;
    }
    let cancelled = false;
    setLinkSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await authFetch(`/api/admin/email/users?q=${encodeURIComponent(q)}`);
        const body = (await res.json()) as { users?: UserSearchHit[] };
        if (!cancelled) setLinkHits(body.users || []);
      } catch {
        if (!cancelled) setLinkHits([]);
      } finally {
        if (!cancelled) setLinkSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [linkQuery, linkTarget, authFetch]);

  const openLinkDialog = (ambassador: AmbassadorListItem) => {
    setLinkTarget(ambassador);
    setLinkQuery(ambassador.email || '');
    setLinkHits([]);
  };

  const closeLinkDialog = () => {
    setLinkTarget(null);
    setLinkQuery('');
    setLinkHits([]);
  };

  const linkAmbassadorUser = async (user: UserSearchHit) => {
    if (!linkTarget) return;
    setLinking(true);
    try {
      const res = await authFetch(`/api/admin/ambassadors/${linkTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'link_user', userId: user.id }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast({ title: 'Could not link', description: body.error, variant: 'destructive' });
        return;
      }
      toast({ title: 'Account linked', description: `${linkTarget.name} → ${user.email}` });
      closeLinkDialog();
      void list.refetch();
    } finally {
      setLinking(false);
    }
  };

  const createAmbassador = async () => {
    if (!form.email.trim()) {
      toast({
        title: 'Email required',
        description:
          contactMode === 'existing'
            ? 'Search and select an existing user, or switch to manual email.'
            : 'Enter an email address.',
        variant: 'destructive',
      });
      return;
    }
    if (contactMode === 'existing' && !form.userId) {
      toast({
        title: 'Select a user',
        description: 'Pick someone from search results, or switch to Manual email.',
        variant: 'destructive',
      });
      return;
    }

    setCreating(true);
    try {
      const res = await authFetch('/api/admin/ambassadors', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          email: form.email,
          userId: form.userId,
          code: form.code || null,
          paymentNotes: form.paymentNotes || null,
          notes: form.notes || null,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast({ title: 'Could not create', description: body.error, variant: 'destructive' });
        return;
      }
      toast({ title: 'Ambassador created' });
      setCreateOpen(false);
      resetCreateForm();
      void list.refetch();
    } finally {
      setCreating(false);
    }
  };

  const generatePayouts = async () => {
    setGenerating(true);
    try {
      const res = await authFetch('/api/admin/ambassadors/payouts', {
        method: 'POST',
        body: JSON.stringify({ action: 'generate' }),
      });
      const body = await res.json();
      if (!res.ok) {
        toast({ title: 'Payout run failed', description: body.error, variant: 'destructive' });
        return;
      }
      toast({
        title: 'Payout run complete',
        description: `Created ${body.created?.length || 0}, skipped ${body.skipped?.length || 0} (under £50 roll over).`,
      });
      void list.refetch();
    } finally {
      setGenerating(false);
    }
  };

  useEffect(() => {
    if (tab === 'signups') void attributions.refetch();
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isChecking) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full rounded-md" />
      </div>
    );
  }
  if (!isAdmin) return null;

  const ambassadors = list.data?.ambassadors || [];

  return (
    <div className="flex flex-col gap-6">
      <StudioPageHeader
        icon={Handshake}
        crumbs={['Revenue', 'Ambassadors']}
        title="Ambassadors"
        description="Codes grant 30 days Premium free. Commission is 25% of the next 12 paid months only (nothing if they never convert). £50 minimum with rollover; 30-day hold."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-md border-border text-xs"
              onClick={() => void list.refetch()}
              disabled={list.isRefreshing}
            >
              {list.isRefreshing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 rounded-md border-border text-xs"
              onClick={() => void generatePayouts()}
              disabled={generating}
            >
              {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Generate payouts
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 rounded-md text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add ambassador
            </Button>
          </>
        }
      />

      {list.error ? <StudioError message={list.error} hint={list.hint} /> : null}

      <div className="flex flex-col gap-4">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          ariaLabel="Ambassador views"
          options={[
            { id: 'ambassadors', label: 'Roster' },
            { id: 'signups', label: 'All signups' },
          ]}
        />

        {tab === 'ambassadors' ? (
          <StudioPanel
            title="Program roster"
            description="Payable balances under £50 roll to the next month. Held amounts wait out the 30-day refund window."
            icon={Handshake}
          >
            {list.isLoading && !list.data ? (
              <div className="p-4">
                <Skeleton className="h-40 w-full rounded-md" />
              </div>
            ) : ambassadors.length === 0 ? (
              <StudioEmpty>No ambassadors yet. Add one and give them a signup code.</StudioEmpty>
            ) : (
              <div className={studioTable.wrap}>
                <table className="w-full min-w-[860px] text-sm">
                  <thead>
                    <tr className={studioTable.headRow}>
                      <th className={`${studioTable.head} px-4 text-left`}>Ambassador</th>
                      <th className={`${studioTable.head} px-4 text-left`}>Codes</th>
                      <th className={`${studioTable.head} px-4 text-left`}>Account</th>
                      <th className={`${studioTable.head} px-4 text-right`}>MTD</th>
                      <th className={`${studioTable.head} px-4 text-right`}>Held</th>
                      <th className={`${studioTable.head} px-4 text-right`}>Payable</th>
                      <th className={`${studioTable.head} px-4 text-right`}>Paid out</th>
                      <th className={`${studioTable.head} px-4 text-left`}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ambassadors.map((a) => (
                      <tr key={a.id} className={studioTable.row}>
                        <td className={`${studioTable.cell} px-4`}>
                          <Link
                            href={`/dashboard/ambassadors/${a.id}`}
                            className="font-medium text-foreground hover:underline"
                          >
                            {a.name}
                          </Link>
                          <div className="text-[11px] text-muted-foreground">{a.email}</div>
                        </td>
                        <td className={`${studioTable.cell} px-4`}>
                          <div className="flex flex-wrap gap-1">
                            {a.codes.length === 0 ? (
                              <span className="text-xs text-muted-foreground">—</span>
                            ) : (
                              a.codes.map((c) => (
                                <Pill key={c.id} tone={c.isActive ? 'muted' : 'default'} mono>
                                  {c.code}
                                </Pill>
                              ))
                            )}
                          </div>
                        </td>
                        <td className={`${studioTable.cell} px-4`}>
                          {a.userId ? (
                            <Pill tone="emerald">Linked</Pill>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 gap-1 rounded-md border-border px-2 text-xs"
                              onClick={() => openLinkDialog(a)}
                            >
                              <Link2 className="h-3 w-3" />
                              Link
                            </Button>
                          )}
                        </td>
                        <td className={`${studioTable.cell} px-4 text-right tabular-nums`}>
                          {a.mtdSignups}
                        </td>
                        <td className={`${studioTable.cell} px-4 text-right font-mono tabular-nums`}>
                          {money(a.heldBalanceGbp)}
                        </td>
                        <td className={`${studioTable.cell} px-4 text-right font-mono font-medium tabular-nums`}>
                          {money(a.payableBalanceGbp)}
                        </td>
                        <td className={`${studioTable.cell} px-4 text-right font-mono tabular-nums text-muted-foreground`}>
                          {money(a.lifetimePaidGbp)}
                        </td>
                        <td className={`${studioTable.cell} px-4`}>{statusPill(a.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </StudioPanel>
        ) : (
          <StudioPanel
            title="All signups"
            description="Every attributed signup across ambassador codes. Search by email, name, or code."
            icon={Search}
            action={
              <div className="flex gap-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    className="h-8 w-52 rounded-md border-border pl-8 text-xs"
                    placeholder="Search…"
                    value={attrQ}
                    onChange={(e) => setAttrQ(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void attributions.refetch();
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-md border-border text-xs"
                  onClick={() => void attributions.refetch()}
                >
                  Search
                </Button>
              </div>
            }
          >
            {attributions.isLoading && !attributions.data ? (
              <div className="p-4">
                <Skeleton className="h-40 w-full rounded-md" />
              </div>
            ) : (attributions.data?.attributions || []).length === 0 ? (
              <StudioEmpty>No attributed signups yet.</StudioEmpty>
            ) : (
              <div className={studioTable.wrap}>
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className={studioTable.headRow}>
                      <th className={`${studioTable.head} px-4 text-left`}>User</th>
                      <th className={`${studioTable.head} px-4 text-left`}>Code</th>
                      <th className={`${studioTable.head} px-4 text-left`}>Ambassador</th>
                      <th className={`${studioTable.head} px-4 text-left`}>Attributed</th>
                      <th className={`${studioTable.head} px-4 text-left`}>Converted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(attributions.data?.attributions || []).map((row) => (
                      <tr key={row.id} className={studioTable.row}>
                        <td className={`${studioTable.cell} px-4`}>
                          <div className="font-medium">{row.name}</div>
                          <div className="text-[11px] text-muted-foreground">{row.email}</div>
                        </td>
                        <td className={`${studioTable.cell} px-4`}>
                          <span className="font-mono text-xs">{row.code || '—'}</span>
                        </td>
                        <td className={`${studioTable.cell} px-4`}>{row.ambassadorName}</td>
                        <td className={`${studioTable.cell} px-4 text-xs tabular-nums text-muted-foreground`}>
                          {format(parseISO(row.attributedAt), 'd MMM yyyy HH:mm')}
                        </td>
                        <td className={`${studioTable.cell} px-4`}>
                          {row.commissionEligible ? (
                            <Pill tone="emerald">Paid</Pill>
                          ) : (
                            <span className="text-xs text-muted-foreground">Trial / pending</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </StudioPanel>
        )}
      </div>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) resetCreateForm();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add ambassador</DialogTitle>
            <DialogDescription>
              Link an existing SeaJourney account when possible (blocks self-referral). Use manual email if they are not a user yet.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="amb-name">Display name</Label>
              <Input
                id="amb-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Shown on admin pages and payout emails"
              />
            </div>

            <div className="grid gap-2">
              <Label>Contact</Label>
              <div
                role="tablist"
                aria-label="Contact source"
                className="inline-flex w-fit flex-wrap items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5"
              >
                {(
                  [
                    { id: 'existing' as const, label: 'Existing user' },
                    { id: 'manual' as const, label: 'Manual email' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={contactMode === opt.id}
                    className={cn(
                      'inline-flex h-7 items-center rounded-[5px] px-2.5 text-xs transition-colors',
                      contactMode === opt.id
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                    onClick={() => {
                      setContactMode(opt.id);
                      setUserQuery('');
                      setUserHits([]);
                      if (opt.id === 'manual') {
                        setForm((f) => ({ ...f, userId: null }));
                        setSelectedUserLabel(null);
                      } else if (opt.id === 'existing' && !form.userId) {
                        setForm((f) => ({ ...f, email: '' }));
                      }
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {contactMode === 'existing' ? (
                <div className="space-y-2">
                  {selectedUserLabel && form.userId ? (
                    <div className="flex items-start justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{selectedUserLabel}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Linked account · self-referral blocked for this user
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 shrink-0 px-2"
                        onClick={clearSelectedUser}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <div className="relative">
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
                        <div className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-md border border-border bg-background shadow-md">
                          {userHits.map((u) => (
                            <button
                              key={u.id}
                              type="button"
                              className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm hover:bg-muted/60"
                              onClick={() => selectExistingUser(u)}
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
                      {userQuery.trim().length >= 2 && !userSearching && userHits.length === 0 ? (
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          No users found.{' '}
                          <button
                            type="button"
                            className="underline underline-offset-2 hover:text-foreground"
                            onClick={() => {
                              setContactMode('manual');
                              setForm((f) => ({
                                ...f,
                                userId: null,
                                email: userQuery.includes('@') ? userQuery.trim() : f.email,
                              }));
                              setSelectedUserLabel(null);
                              setUserQuery('');
                            }}
                          >
                            Enter email manually
                          </button>
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid gap-1.5">
                  <Input
                    id="amb-email"
                    type="email"
                    placeholder="ambassador@example.com"
                    value={form.email}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, email: e.target.value, userId: null }))
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Use this when they do not have a SeaJourney account yet. You can link a user later.
                  </p>
                </div>
              )}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="amb-code">First code (optional)</Label>
              <Input
                id="amb-code"
                placeholder="e.g. JANE25"
                value={form.code}
                onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="amb-pay">Payment notes</Label>
              <Input
                id="amb-pay"
                placeholder="PayPal / bank details"
                value={form.paymentNotes}
                onChange={(e) => setForm((f) => ({ ...f, paymentNotes: e.target.value }))}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="amb-notes">Internal notes</Label>
              <Textarea
                id="amb-notes"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void createAmbassador()} disabled={creating}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!linkTarget}
        onOpenChange={(open) => {
          if (!open) closeLinkDialog();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link SeaJourney account</DialogTitle>
            <DialogDescription>
              {linkTarget
                ? `Search for the user who should access the Ambassador portal for ${linkTarget.name}.`
                : 'Search for a user to link.'}
            </DialogDescription>
          </DialogHeader>
          <div className="relative py-2">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="Search by email or name…"
              value={linkQuery}
              onChange={(e) => setLinkQuery(e.target.value)}
              autoComplete="off"
            />
            {linkSearching ? (
              <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />
            ) : null}
            {linkHits.length > 0 ? (
              <div className="mt-2 max-h-56 overflow-auto rounded-md border border-border">
                {linkHits.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    className="flex w-full flex-col items-start gap-0.5 border-b border-border px-3 py-2 text-left text-sm last:border-0 hover:bg-muted/60 disabled:opacity-50"
                    disabled={linking}
                    onClick={() => void linkAmbassadorUser(u)}
                  >
                    <span className="font-medium">{u.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {u.email}
                      {u.role ? ` · ${u.role}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            ) : linkQuery.trim().length >= 2 && !linkSearching ? (
              <p className="mt-2 text-xs text-muted-foreground">No users found.</p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeLinkDialog} disabled={linking}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
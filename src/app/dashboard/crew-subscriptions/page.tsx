'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { differenceInDays, format, parseISO, startOfDay } from 'date-fns';
import {
  ArrowRightLeft,
  ArrowUpRight,
  CreditCard,
  Loader2,
  MoreHorizontal,
  Search,
  Users,
} from 'lucide-react';

import { DashboardHeader } from '@/components/dashboard/dashboard-home-ui';
import {
  AdminManualPlanDialog,
  AdminStripePlanDialog,
  type AdminManageAccount,
} from '@/components/admin/admin-subscription-dialogs';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import {
  formatAdminBillingDate,
  normalizeAdminBillingStatus,
  type AdminPlanPrice,
} from '@/lib/admin/account-format';
import {
  MANUAL_CREW_TIERS,
  MANUAL_VESSEL_TIERS,
  defaultTierForAdminRole,
  normalizeAdminRole,
  normalizeAdminStatus,
} from '@/lib/admin/manual-subscription';
import { formatSubscriptionTierLabel } from '@/lib/subscription-tier-labels';
import { cn } from '@/lib/utils';
import { useSupabase, useUser } from '@/supabase';
import { useDoc } from '@/supabase/database';
import type { UserProfile } from '@/lib/types';

type CrewAccountRow = {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  role: string;
  subscriptionTier: string;
  subscriptionStatus: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean | null;
  pendingSubscriptionTier: string | null;
  pendingChangeEffectiveAt: string | null;
  vesselName: string | null;
  lastSignInAt: string | null;
  daysSinceLastLogin: number | null;
  isTesting: boolean;
  emailConfirmed: boolean | null;
  isDisabled: boolean | null;
};

function displayName(row: Pick<CrewAccountRow, 'firstName' | 'lastName' | 'username' | 'email'>) {
  return `${row.firstName} ${row.lastName}`.trim() || row.username || row.email || 'Account';
}

function statusClass(status: string) {
  const value = normalizeAdminBillingStatus(status);
  if (value === 'active') return 'text-emerald-600';
  if (value === 'past-due') return 'text-amber-600';
  return 'text-muted-foreground';
}

export default function CrewAccountsPage() {
  const { user } = useUser();
  const { supabase } = useSupabase();
  const router = useRouter();
  const { toast } = useToast();
  const { data: userProfileRaw, isLoading: isLoadingProfile } = useDoc<UserProfile>(
    'users',
    user?.id,
  );

  const userProfile = useMemo(() => {
    if (!userProfileRaw) return null;
    const role = (userProfileRaw as { role?: string }).role || userProfileRaw.role || 'crew';
    return { ...userProfileRaw, role } as UserProfile;
  }, [userProfileRaw]);
  const isAdmin = userProfile?.role === 'admin';

  useEffect(() => {
    if (!isLoadingProfile && userProfile && !isAdmin) router.push('/dashboard');
  }, [isAdmin, isLoadingProfile, userProfile, router]);

  const [rows, setRows] = useState<CrewAccountRow[]>([]);
  const [prices, setPrices] = useState<AdminPlanPrice[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isPricesLoading, setIsPricesLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [planFilter, setPlanFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [verificationFilter, setVerificationFilter] = useState('all');
  const [testingFilter, setTestingFilter] = useState('hide');
  const [sortBy, setSortBy] = useState<'name' | 'lastLogin' | 'nextPayment'>('lastLogin');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [stripeAccount, setStripeAccount] = useState<AdminManageAccount | null>(null);
  const [manualAccount, setManualAccount] = useState<AdminManageAccount | null>(null);
  const [manualRole, setManualRole] = useState('crew');
  const [manualTier, setManualTier] = useState('free');
  const [manualStatus, setManualStatus] = useState('inactive');

  const authFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Not signed in');
      return fetch(url, {
        ...init,
        headers: {
          ...init.headers,
          Authorization: `Bearer ${session.access_token}`,
        },
      });
    },
    [supabase],
  );

  const loadAccounts = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('users')
        .select(
          'id, email, first_name, last_name, username, role, subscription_tier, subscription_status, stripe_customer_id, stripe_subscription_id, current_period_end, cancel_at_period_end, pending_subscription_tier, pending_change_effective_at, active_vessel_id, last_sign_in_at, is_testing',
        )
        .in('role', ['crew', 'captain', 'admin'])
        .order('created_at', { ascending: false });

      if (error) {
        toast({
          variant: 'destructive',
          title: 'Could not load crew accounts',
          description: error.message,
        });
        setRows([]);
        return;
      }

      const today = startOfDay(new Date());
      const todayIso = format(today, 'yyyy-MM-dd');
      const userIds = (data || []).map((row) => row.id as string);
      const vesselIdByUser = new Map<string, string>();

      if (userIds.length > 0) {
        const { data: assignments } = await supabase
          .from('vessel_assignments')
          .select('user_id, vessel_id, start_date, end_date')
          .in('user_id', userIds)
          .or(`end_date.is.null,end_date.gte.${todayIso}`)
          .order('start_date', { ascending: false });
        for (const assignment of assignments ?? []) {
          const userId = assignment.user_id as string;
          const vesselId = assignment.vessel_id as string | null;
          if (!userId || !vesselId || vesselIdByUser.has(userId)) continue;
          vesselIdByUser.set(userId, vesselId);
        }
      }

      const vesselIds = Array.from(
        new Set([
          ...vesselIdByUser.values(),
          ...(data || [])
            .map((row) => row.active_vessel_id as string | null)
            .filter((id): id is string => !!id),
        ]),
      );
      const vesselNameById = new Map<string, string>();
      if (vesselIds.length > 0) {
        const { data: vessels } = await supabase
          .from('vessels_public_identity')
          .select('id, name')
          .in('id', vesselIds);
        for (const vessel of vessels ?? []) {
          if (vessel.id && vessel.name) {
            vesselNameById.set(vessel.id as string, vessel.name as string);
          }
        }
      }

      setRows(
        (data || []).map((row) => {
          const lastSignInAt = (row.last_sign_in_at as string | null) ?? null;
          const vesselId =
            vesselIdByUser.get(row.id as string) ||
            ((row.active_vessel_id as string | null) ?? null);
          return {
            id: row.id as string,
            firstName: (row.first_name as string) || '',
            lastName: (row.last_name as string) || '',
            username: (row.username as string) || '',
            email: (row.email as string) || '',
            role: (row.role as string) || 'crew',
            subscriptionTier: ((row.subscription_tier as string) || 'free').toLowerCase(),
            subscriptionStatus: normalizeAdminBillingStatus(row.subscription_status as string),
            stripeCustomerId: (row.stripe_customer_id as string) || null,
            stripeSubscriptionId: (row.stripe_subscription_id as string) || null,
            currentPeriodEnd: (row.current_period_end as string) || null,
            cancelAtPeriodEnd: (row.cancel_at_period_end as boolean | null) ?? null,
            pendingSubscriptionTier: (row.pending_subscription_tier as string) || null,
            pendingChangeEffectiveAt: (row.pending_change_effective_at as string) || null,
            vesselName: vesselId ? vesselNameById.get(vesselId) ?? null : null,
            lastSignInAt,
            daysSinceLastLogin: lastSignInAt
              ? differenceInDays(today, new Date(lastSignInAt))
              : null,
            isTesting: row.is_testing === true,
            emailConfirmed: null,
            isDisabled: null,
          };
        }),
      );

      try {
        const res = await authFetch('/api/admin/users/auth?list=all');
        if (res.ok) {
          const json = (await res.json()) as {
            users: Array<{ id: string; isConfirmed: boolean; isDisabled?: boolean }>;
          };
          const confirmed = new Map(json.users.map((item) => [item.id, item.isConfirmed]));
          const disabled = new Map(json.users.map((item) => [item.id, Boolean(item.isDisabled)]));
          setRows((prev) =>
            prev.map((row) => ({
              ...row,
              emailConfirmed: confirmed.has(row.id) ? confirmed.get(row.id) ?? false : row.emailConfirmed,
              isDisabled: disabled.has(row.id) ? disabled.get(row.id) ?? false : row.isDisabled,
            })),
          );
        }
      } catch (error) {
        console.warn('[crew accounts] auth list', error);
      }
    } finally {
      setIsLoading(false);
    }
  }, [authFetch, isAdmin, supabase, toast]);

  const loadPrices = useCallback(async () => {
    if (!isAdmin) return;
    setIsPricesLoading(true);
    try {
      const res = await authFetch('/api/admin/crew-subscription-prices');
      const json = await res.json().catch(() => ({}));
      setPrices(Array.isArray(json.prices) ? json.prices : []);
    } catch (error) {
      console.error('[crew accounts] prices', error);
      setPrices([]);
    } finally {
      setIsPricesLoading(false);
    }
  }, [authFetch, isAdmin]);

  useEffect(() => {
    if (!isAdmin || !user?.id) {
      setIsLoading(false);
      return;
    }
    void loadAccounts();
    void loadPrices();
  }, [isAdmin, user?.id, loadAccounts, loadPrices]);

  const filteredRows = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return rows.filter((row) => {
      if (roleFilter !== 'all' && row.role !== roleFilter) return false;
      if (planFilter !== 'all' && row.subscriptionTier !== planFilter) return false;
      if (statusFilter !== 'all' && row.subscriptionStatus !== statusFilter) return false;
      if (verificationFilter === 'verified' && row.emailConfirmed !== true) return false;
      if (verificationFilter === 'unverified' && row.emailConfirmed !== false) return false;
      if (testingFilter === 'hide' && row.isTesting) return false;
      if (testingFilter === 'only' && !row.isTesting) return false;
      if (!query) return true;
      return [row.firstName, row.lastName, row.username, row.email, row.vesselName ?? '']
        .join(' ')
        .toLowerCase()
        .includes(query);
    }).sort((a, b) => {
      if (sortBy === 'name') {
        return displayName(a).localeCompare(displayName(b));
      }
      if (sortBy === 'nextPayment') {
        if (!a.currentPeriodEnd && !b.currentPeriodEnd) return 0;
        if (!a.currentPeriodEnd) return 1;
        if (!b.currentPeriodEnd) return -1;
        return a.currentPeriodEnd.localeCompare(b.currentPeriodEnd);
      }
      if (a.daysSinceLastLogin == null && b.daysSinceLastLogin == null) return 0;
      if (a.daysSinceLastLogin == null) return 1;
      if (b.daysSinceLastLogin == null) return -1;
      return a.daysSinceLastLogin - b.daysSinceLastLogin;
    });
  }, [
    rows,
    searchTerm,
    roleFilter,
    planFilter,
    statusFilter,
    verificationFilter,
    testingFilter,
    sortBy,
  ]);

  const stats = useMemo(() => {
    const liveRows = rows.filter((row) => !row.isTesting);
    const paid = liveRows.filter((row) =>
      ['premium', 'standard', 'professional', 'pro'].includes(row.subscriptionTier),
    ).length;
    const pastDue = liveRows.filter((row) => row.subscriptionStatus === 'past-due').length;
    const cancelling = liveRows.filter((row) => row.cancelAtPeriodEnd).length;
    return { total: rows.length, paid, pastDue, cancelling };
  }, [rows]);

  const selected = rows.find((row) => row.id === selectedId) ?? null;

  const toManageAccount = (row: CrewAccountRow): AdminManageAccount => ({
    id: row.id,
    name: displayName(row),
    email: row.email,
    role: row.role,
    subscriptionTier: row.subscriptionTier,
    subscriptionStatus: row.subscriptionStatus,
    stripeSubscriptionId: row.stripeSubscriptionId,
  });

  const openManual = (row: CrewAccountRow) => {
    const role = normalizeAdminRole(row.role);
    setManualRole(role);
    setManualTier(defaultTierForAdminRole(role, row.subscriptionTier));
    setManualStatus(normalizeAdminStatus(row.subscriptionStatus));
    setManualAccount(toManageAccount(row));
  };

  const applyStripePlan = async (priceId: string) => {
    if (!stripeAccount) return;
    setSavingUserId(stripeAccount.id);
    try {
      const res = await authFetch('/api/admin/users/crew-subscription', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: stripeAccount.id,
          action: 'stripe_plan',
          priceId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          variant: 'destructive',
          title: 'Plan change failed',
          description: typeof json.error === 'string' ? json.error : res.statusText,
        });
        return;
      }
      toast({
        title:
          json.mode === 'upgrade_applied'
            ? 'Upgrade applied'
            : json.mode === 'downgrade_scheduled'
              ? 'Downgrade scheduled'
              : 'Plan updated',
        description:
          json.mode === 'downgrade_scheduled'
            ? 'The new plan starts on the next billing date.'
            : json.message || 'Subscription updated.',
      });
      setStripeAccount(null);
      await loadAccounts();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Request failed',
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  const applyManual = async () => {
    if (!manualAccount) return;
    setSavingUserId(manualAccount.id);
    try {
      const res = await authFetch('/api/admin/users/crew-subscription', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: manualAccount.id,
          action: 'manual',
          role: manualRole,
          subscriptionTier: manualTier,
          subscriptionStatus: manualStatus,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          variant: 'destructive',
          title: 'Update failed',
          description: typeof json.error === 'string' ? json.error : res.statusText,
        });
        return;
      }
      toast({
        title: 'Saved',
        description:
          json.warning ||
          (json.roleChanged && manualRole === 'vessel'
            ? 'Account converted to a vessel manager.'
            : 'Account type, plan and status updated.'),
      });
      setManualAccount(null);
      await loadAccounts();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Request failed',
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  if (isLoadingProfile) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (!isAdmin) return null;

  return (
    <div className="flex flex-col gap-6">
      <DashboardHeader
        icon={Users}
        breadcrumb="Crew accounts"
        title="Crew accounts"
        description="Find crew and captain accounts, check the current plan and next payment, and change billing without leaving this page. Paid, past due, and cancelling counts exclude testing accounts."
        actions={
          <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" asChild>
            <Link href="/dashboard/users/transfer">
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Transfer email
            </Link>
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Accounts', value: stats.total },
          { label: 'Paid plans', value: stats.paid },
          { label: 'Past due', value: stats.pastDue },
          { label: 'Cancelling', value: stats.cancelling },
        ].map((item) => (
          <div key={item.label} className="rounded-md border border-border bg-muted/30 px-4 py-3">
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p className="mt-1 font-mono text-2xl tabular-nums">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Search name, email, vessel…"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Select value={roleFilter} onValueChange={setRoleFilter}>
          <SelectTrigger className="h-8 w-full text-xs lg:w-[140px]">
            <SelectValue placeholder="Role" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            <SelectItem value="crew">Crew</SelectItem>
            <SelectItem value="captain">Captain</SelectItem>
            <SelectItem value="admin">Admin</SelectItem>
          </SelectContent>
        </Select>
        <Select value={planFilter} onValueChange={setPlanFilter}>
          <SelectTrigger className="h-8 w-full text-xs lg:w-[180px]">
            <SelectValue placeholder="Plan" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All plans</SelectItem>
            {MANUAL_CREW_TIERS.map((tier) => (
              <SelectItem key={tier.value} value={tier.value}>
                {tier.label}
              </SelectItem>
            ))}
            <SelectItem value="vessel_linked">Vessel linked</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-8 w-full text-xs lg:w-[150px]">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
            <SelectItem value="past-due">Past due</SelectItem>
          </SelectContent>
        </Select>
        <Select value={verificationFilter} onValueChange={setVerificationFilter}>
          <SelectTrigger className="h-8 w-full text-xs lg:w-[160px]">
            <SelectValue placeholder="Verification" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any verification</SelectItem>
            <SelectItem value="verified">Verified only</SelectItem>
            <SelectItem value="unverified">Unverified only</SelectItem>
          </SelectContent>
        </Select>
        <Select value={testingFilter} onValueChange={setTestingFilter}>
          <SelectTrigger className="h-8 w-full text-xs lg:w-[150px]">
            <SelectValue placeholder="Testing" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any testing flag</SelectItem>
            <SelectItem value="hide">Hide testing</SelectItem>
            <SelectItem value="only">Testing only</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={sortBy}
          onValueChange={(value) => setSortBy(value as 'name' | 'lastLogin' | 'nextPayment')}
        >
          <SelectTrigger className="h-8 w-full text-xs lg:w-[170px]">
            <SelectValue placeholder="Sort by" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="lastLogin">Sort: last login</SelectItem>
            <SelectItem value="nextPayment">Sort: next payment</SelectItem>
            <SelectItem value="name">Sort: name</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground lg:ml-auto">
          {filteredRows.length} of {rows.length} shown
        </p>
      </div>

      <div className="overflow-hidden rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Account</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Next payment</TableHead>
              <TableHead className="hidden lg:table-cell">Vessel</TableHead>
              <TableHead className="hidden md:table-cell">Last sign in</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={7} className="h-32 text-center text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading crew accounts…
                  </span>
                </TableCell>
              </TableRow>
            ) : filteredRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-32 text-center text-sm text-muted-foreground">
                  No crew accounts match these filters.
                </TableCell>
              </TableRow>
            ) : (
              filteredRows.map((row) => (
                <TableRow
                  key={row.id}
                  className="cursor-pointer"
                  onClick={() => setSelectedId(row.id)}
                >
                  <TableCell>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium">{displayName(row)}</span>
                        <span className="rounded border px-1 text-[10px] capitalize text-muted-foreground">
                          {row.role}
                        </span>
                        {row.isTesting ? (
                          <span className="rounded border border-amber-500/40 px-1 text-[10px] text-amber-700">
                            Testing
                          </span>
                        ) : null}
                        {row.isDisabled ? (
                          <span className="rounded border border-destructive/40 px-1 text-[10px] text-destructive">
                            Disabled
                          </span>
                        ) : null}
                        {row.emailConfirmed === false ? (
                          <span className="rounded border px-1 text-[10px] text-muted-foreground">
                            Unverified
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{row.email}</p>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {formatSubscriptionTierLabel(row.subscriptionTier)}
                  </TableCell>
                  <TableCell className={cn('text-sm capitalize', statusClass(row.subscriptionStatus))}>
                    {row.subscriptionStatus}
                  </TableCell>
                  <TableCell className="text-sm">
                    <div>{formatAdminBillingDate(row.currentPeriodEnd)}</div>
                    {row.cancelAtPeriodEnd ? (
                      <div className="text-xs text-amber-700">Cancels at period end</div>
                    ) : null}
                    {row.pendingSubscriptionTier && row.pendingChangeEffectiveAt ? (
                      <div className="text-xs text-muted-foreground">
                        → {formatSubscriptionTierLabel(row.pendingSubscriptionTier)} on{' '}
                        {formatAdminBillingDate(row.pendingChangeEffectiveAt)}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="hidden text-sm lg:table-cell">
                    {row.vesselName || '—'}
                  </TableCell>
                  <TableCell className="hidden text-sm md:table-cell">
                    {row.lastSignInAt
                      ? `${format(parseISO(row.lastSignInAt), 'd MMM yyyy')}${
                          row.daysSinceLastLogin != null ? ` · ${row.daysSinceLastLogin}d ago` : ''
                        }`
                      : 'Never'}
                  </TableCell>
                  <TableCell onClick={(event) => event.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={savingUserId === row.id}
                          aria-label="Manage account"
                        >
                          {savingUserId === row.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <MoreHorizontal className="h-4 w-4" />
                          )}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setSelectedId(row.id)}>
                          View details
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href={`/dashboard/users/${row.id}`}>Open full profile</Link>
                        </DropdownMenuItem>
                        {row.role !== 'admin' ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled={!row.stripeSubscriptionId}
                              onClick={() => setStripeAccount(toManageAccount(row))}
                            >
                              Change Stripe plan
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => openManual(row)}>
                              Set plan manually
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {selected ? (
            <>
              <SheetHeader>
                <SheetTitle>{displayName(selected)}</SheetTitle>
                <SheetDescription>{selected.email}</SheetDescription>
              </SheetHeader>
              <div className="mt-6 space-y-5">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Role</dt>
                    <dd className="capitalize">{selected.role}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Plan</dt>
                    <dd>{formatSubscriptionTierLabel(selected.subscriptionTier)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Status</dt>
                    <dd className={cn('capitalize', statusClass(selected.subscriptionStatus))}>
                      {selected.subscriptionStatus}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Next payment</dt>
                    <dd>{formatAdminBillingDate(selected.currentPeriodEnd)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Vessel</dt>
                    <dd>{selected.vesselName || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Verified</dt>
                    <dd>
                      {selected.emailConfirmed == null
                        ? '…'
                        : selected.emailConfirmed
                          ? 'Yes'
                          : 'No'}
                    </dd>
                  </div>
                </dl>
                {selected.cancelAtPeriodEnd ? (
                  <p className="text-sm text-amber-700">This plan cancels at the end of the period.</p>
                ) : null}
                {selected.pendingSubscriptionTier && selected.pendingChangeEffectiveAt ? (
                  <p className="text-sm text-muted-foreground">
                    Scheduled change to {formatSubscriptionTierLabel(selected.pendingSubscriptionTier)} on{' '}
                    {formatAdminBillingDate(selected.pendingChangeEffectiveAt)}.
                  </p>
                ) : null}
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p>Customer: {selected.stripeCustomerId || '—'}</p>
                  <p>Subscription: {selected.stripeSubscriptionId || '—'}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selected.role !== 'admin' ? (
                    <>
                      <Button
                        size="sm"
                        disabled={!selected.stripeSubscriptionId}
                        onClick={() => setStripeAccount(toManageAccount(selected))}
                      >
                        <CreditCard className="mr-1.5 h-3.5 w-3.5" />
                        Change Stripe plan
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => openManual(selected)}>
                        Set plan manually
                      </Button>
                    </>
                  ) : null}
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/dashboard/users/${selected.id}`}>
                      Open full profile
                      <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
                    </Link>
                  </Button>
                </div>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>

      <AdminStripePlanDialog
        account={stripeAccount}
        prices={prices}
        pricesLoading={isPricesLoading}
        saving={!!savingUserId}
        onClose={() => setStripeAccount(null)}
        onSelectPrice={(priceId) => void applyStripePlan(priceId)}
      />
      <AdminManualPlanDialog
        account={manualAccount}
        role={manualRole}
        tier={manualTier}
        status={manualStatus}
        saving={!!savingUserId}
        onRoleChange={(role) => {
          setManualRole(role);
          const options = role === 'vessel' ? MANUAL_VESSEL_TIERS : MANUAL_CREW_TIERS;
          if (!options.some((item) => item.value === manualTier)) {
            setManualTier(defaultTierForAdminRole(role, manualTier));
          }
        }}
        onTierChange={setManualTier}
        onStatusChange={setManualStatus}
        onClose={() => setManualAccount(null)}
        onSave={() => void applyManual()}
      />
    </div>
  );
}

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowUpRight,
  CreditCard,
  Loader2,
  MoreHorizontal,
  Search,
  Ship,
  Unlink,
} from 'lucide-react';

import { DashboardHeader } from '@/components/dashboard/dashboard-home-ui';
import {
  AdminManualPlanDialog,
  AdminStripePlanDialog,
  type AdminManageAccount,
} from '@/components/admin/admin-subscription-dialogs';
import { AdminVesselSeatPanel } from '@/components/admin/admin-vessel-seat-panel';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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

type VesselAccountRow = {
  key: string;
  vesselId: string | null;
  vesselName: string;
  isOfficial: boolean;
  managerId: string | null;
  managerName: string;
  managerEmail: string;
  subscriptionTier: string;
  subscriptionStatus: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean | null;
  pendingSubscriptionTier: string | null;
  pendingChangeEffectiveAt: string | null;
  totalCrewCount: number;
  billableSeats: number;
  grandfatheredSeats: number;
  isTesting: boolean;
};

function statusClass(status: string) {
  const value = normalizeAdminBillingStatus(status);
  if (value === 'active') return 'text-emerald-600';
  if (value === 'past-due') return 'text-amber-600';
  return 'text-muted-foreground';
}

export default function VesselAccountsPage() {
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

  const [rows, setRows] = useState<VesselAccountRow[]>([]);
  const [prices, setPrices] = useState<AdminPlanPrice[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isPricesLoading, setIsPricesLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [planFilter, setPlanFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState('all');
  const [testingFilter, setTestingFilter] = useState('hide');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [stripeAccount, setStripeAccount] = useState<AdminManageAccount | null>(null);
  const [manualAccount, setManualAccount] = useState<AdminManageAccount | null>(null);
  const [manualRole, setManualRole] = useState('vessel');
  const [manualTier, setManualTier] = useState('vessel_standard');
  const [manualStatus, setManualStatus] = useState('inactive');
  const [unlinkTarget, setUnlinkTarget] = useState<VesselAccountRow | null>(null);
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [migrationPreview, setMigrationPreview] = useState<{
    candidates: number;
    scheduled: number;
    converted: number;
    skipped: number;
    failed: number;
  } | null>(null);
  const [isPreviewingMigration, setIsPreviewingMigration] = useState(false);
  const [isRunningMigration, setIsRunningMigration] = useState(false);
  const [confirmMigration, setConfirmMigration] = useState(false);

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
    if (!isAdmin || !user?.id) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const [{ data: vessels, error: vesselsError }, { data: managers, error: managersError }] =
        await Promise.all([
          supabase.from('vessels').select('*').order('name', { ascending: true }),
          supabase
            .from('users')
            .select(
              'id, email, first_name, last_name, subscription_tier, subscription_status, stripe_customer_id, stripe_subscription_id, current_period_end, cancel_at_period_end, pending_subscription_tier, pending_change_effective_at, active_vessel_id, is_testing',
            )
            .eq('role', 'vessel'),
        ]);

      if (vesselsError || managersError) {
        toast({
          variant: 'destructive',
          title: 'Could not load vessel accounts',
          description: vesselsError?.message || managersError?.message,
        });
        setRows([]);
        return;
      }

      const { data: assignments } = await supabase
        .from('vessel_assignments')
        .select('vessel_id, user_id, grandfather_crew_boost')
        .is('end_date', null);

      const userIds = [...new Set((assignments || []).map((row) => row.user_id))];
      const roleByUser = new Map<string, string>();
      if (userIds.length > 0) {
        const { data: assignedUsers } = await supabase
          .from('users')
          .select('id, role')
          .in('id', userIds);
        for (const assigned of assignedUsers ?? []) {
          roleByUser.set(assigned.id as string, (assigned.role as string) || 'crew');
        }
      }

      const totalCrew = new Map<string, number>();
      const counted = new Set<string>();
      const grandfathered = new Map<string, number>();
      for (const assignment of assignments ?? []) {
        if (roleByUser.get(assignment.user_id as string) === 'vessel') continue;
        const vesselId = assignment.vessel_id as string;
        const key = vesselId + ':' + assignment.user_id;
        if (counted.has(key)) continue;
        counted.add(key);
        totalCrew.set(vesselId, (totalCrew.get(vesselId) || 0) + 1);
        if (assignment.grandfather_crew_boost) {
          grandfathered.set(vesselId, (grandfathered.get(vesselId) || 0) + 1);
        }
      }

      const managersById = new Map((managers || []).map((manager) => [manager.id as string, manager]));
      const linkedManagerIds = new Set<string>();

      const vesselRows: VesselAccountRow[] = (vessels || []).map((vessel) => {
        const managerFromColumn = vessel.vessel_manager_id
          ? managersById.get(vessel.vessel_manager_id as string)
          : undefined;
        const managerFromActive = (managers || []).find(
          (manager) => manager.active_vessel_id === vessel.id,
        );
        const manager = managerFromColumn || managerFromActive;
        if (manager?.id) linkedManagerIds.add(manager.id as string);
        const managerName = manager
          ? `${manager.first_name || ''} ${manager.last_name || ''}`.trim() ||
            (manager.email as string) ||
            'Manager'
          : vessel.vessel_manager_id
            ? 'Manager linked'
            : 'No manager';

        return {
          key: `vessel:${vessel.id}`,
          vesselId: vessel.id as string,
          vesselName: (vessel.name as string) || 'Untitled vessel',
          isOfficial: vessel.is_official === true || vessel.is_official === 'true',
          managerId: (manager?.id as string) || (vessel.vessel_manager_id as string) || null,
          managerName,
          managerEmail:
            (manager?.email as string) ||
            (vessel.vessel_manager_id ? 'Manager linked (profile missing)' : 'No manager assigned'),
          subscriptionTier: ((manager?.subscription_tier as string) || 'free').toLowerCase(),
          subscriptionStatus: normalizeAdminBillingStatus(manager?.subscription_status as string),
          stripeCustomerId: (manager?.stripe_customer_id as string) || null,
          stripeSubscriptionId: (manager?.stripe_subscription_id as string) || null,
          currentPeriodEnd: (manager?.current_period_end as string) || null,
          cancelAtPeriodEnd: (manager?.cancel_at_period_end as boolean | null) ?? null,
          pendingSubscriptionTier: (manager?.pending_subscription_tier as string) || null,
          pendingChangeEffectiveAt: (manager?.pending_change_effective_at as string) || null,
          totalCrewCount: totalCrew.get(vessel.id as string) || 0,
          billableSeats: totalCrew.get(vessel.id as string) || 0,
          grandfatheredSeats: grandfathered.get(vessel.id as string) || 0,
          isTesting: manager?.is_testing === true,
        };
      });

      const unlinkedManagers: VesselAccountRow[] = (managers || [])
        .filter((manager) => !linkedManagerIds.has(manager.id as string))
        .map((manager) => ({
          key: `manager:${manager.id}`,
          vesselId: null,
          vesselName: 'No vessel linked',
          isOfficial: false,
          managerId: manager.id as string,
          managerName:
            `${manager.first_name || ''} ${manager.last_name || ''}`.trim() ||
            (manager.email as string) ||
            'Vessel manager',
          managerEmail: (manager.email as string) || '',
          subscriptionTier: ((manager.subscription_tier as string) || 'free').toLowerCase(),
          subscriptionStatus: normalizeAdminBillingStatus(manager.subscription_status as string),
          stripeCustomerId: (manager.stripe_customer_id as string) || null,
          stripeSubscriptionId: (manager.stripe_subscription_id as string) || null,
          currentPeriodEnd: (manager.current_period_end as string) || null,
          cancelAtPeriodEnd: (manager.cancel_at_period_end as boolean | null) ?? null,
          pendingSubscriptionTier: (manager.pending_subscription_tier as string) || null,
          pendingChangeEffectiveAt: (manager.pending_change_effective_at as string) || null,
          totalCrewCount: 0,
          billableSeats: 0,
          grandfatheredSeats: 0,
          isTesting: manager.is_testing === true,
        }));

      setRows([...vesselRows, ...unlinkedManagers]);
    } catch (error) {
      console.error('[vessel accounts]', error);
      setRows([]);
    } finally {
      setIsLoading(false);
    }
  }, [isAdmin, supabase, toast, user?.id]);

  const loadPrices = useCallback(async () => {
    if (!isAdmin) return;
    setIsPricesLoading(true);
    try {
      const res = await authFetch('/api/admin/vessel-subscription-prices');
      const json = await res.json().catch(() => ({}));
      setPrices(Array.isArray(json.prices) ? json.prices : []);
    } catch (error) {
      console.error('[vessel accounts] prices', error);
      setPrices([]);
    } finally {
      setIsPricesLoading(false);
    }
  }, [authFetch, isAdmin]);

  useEffect(() => {
    if (!isAdmin || !user?.id || isLoadingProfile) {
      setIsLoading(false);
      return;
    }
    void loadAccounts();
    void loadPrices();
  }, [isAdmin, user?.id, isLoadingProfile, loadAccounts, loadPrices]);

  const filteredRows = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return rows.filter((row) => {
      if (planFilter !== 'all' && row.subscriptionTier !== planFilter) return false;
      if (statusFilter !== 'all' && row.subscriptionStatus !== statusFilter) return false;
      if (kindFilter === 'vessels' && !row.vesselId) return false;
      if (kindFilter === 'unmanaged' && !(row.vesselId && !row.managerId)) return false;
      if (kindFilter === 'unlinked' && row.vesselId) return false;
      if (testingFilter === 'hide' && row.isTesting) return false;
      if (testingFilter === 'only' && !row.isTesting) return false;
      if (!query) return true;
      return [row.vesselName, row.managerName, row.managerEmail]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [rows, searchTerm, planFilter, statusFilter, kindFilter, testingFilter]);

  const stats = useMemo(() => {
    const liveRows = rows.filter((row) => !row.isTesting);
    const vessels = rows.filter((row) => row.vesselId).length;
    const paid = liveRows.filter((row) =>
      ['vessel_standard', 'vessel_plus', 'vessel_lite', 'vessel_basic', 'vessel_pro', 'vessel_fleet'].includes(
        row.subscriptionTier,
      ),
    ).length;
    const unmanaged = rows.filter((row) => row.vesselId && !row.managerId).length;
    const cancelling = liveRows.filter((row) => row.cancelAtPeriodEnd).length;
    return { vessels, paid, unmanaged, cancelling };
  }, [rows]);

  const selected = rows.find((row) => row.key === selectedKey) ?? null;

  const toManageAccount = (row: VesselAccountRow): AdminManageAccount | null => {
    if (!row.managerId) return null;
    return {
      id: row.managerId,
      name: row.managerName,
      email: row.managerEmail,
      role: 'vessel',
      subscriptionTier: row.subscriptionTier,
      subscriptionStatus: row.subscriptionStatus,
      stripeSubscriptionId: row.stripeSubscriptionId,
    };
  };

  const openManual = (row: VesselAccountRow) => {
    const account = toManageAccount(row);
    if (!account) return;
    setManualRole('vessel');
    setManualTier(defaultTierForAdminRole('vessel', row.subscriptionTier));
    setManualStatus(normalizeAdminStatus(row.subscriptionStatus));
    setManualAccount(account);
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
        description: json.warning || 'Account type, plan and status updated.',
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

  const unlinkManager = async () => {
    if (!unlinkTarget?.vesselId) return;
    setIsUnlinking(true);
    try {
      const res = await authFetch('/api/admin/vessels/unlink-manager', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vesselId: unlinkTarget.vesselId,
          managerUserId: unlinkTarget.managerId || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          variant: 'destructive',
          title: 'Could not remove manager',
          description: typeof json.error === 'string' ? json.error : res.statusText,
        });
        return;
      }
      toast({
        title: 'Manager removed',
        description: `${unlinkTarget.vesselName} is unmanaged.`,
      });
      setUnlinkTarget(null);
      await loadAccounts();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Could not remove manager',
        description: error instanceof Error ? error.message : 'Unexpected error',
      });
    } finally {
      setIsUnlinking(false);
    }
  };

  const previewPremiumToPlus = async () => {
    setIsPreviewingMigration(true);
    try {
      const response = await authFetch('/api/admin/premium-to-plus');
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not preview the Plus transfer');
      setMigrationPreview({
        candidates: Number(body.candidates || 0),
        scheduled: Number(body.scheduled || 0),
        converted: Number(body.converted || 0),
        skipped: Number(body.skipped || 0),
        failed: Number(body.failed || 0),
      });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Could not preview Plus transfer',
        description: error instanceof Error ? error.message : 'Unexpected error',
      });
    } finally {
      setIsPreviewingMigration(false);
    }
  };

  const runPremiumToPlus = async () => {
    setIsRunningMigration(true);
    try {
      const response = await authFetch('/api/admin/premium-to-plus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not schedule the Plus transfer');
      setMigrationPreview({
        candidates: Number(body.candidates || 0),
        scheduled: Number(body.scheduled || 0),
        converted: Number(body.converted || 0),
        skipped: Number(body.skipped || 0),
        failed: Number(body.failed || 0),
      });
      setConfirmMigration(false);
      toast({
        title: 'Plus transfer scheduled',
        description: `${body.scheduled || 0} paid plans will change at renewal. ${body.converted || 0} complimentary plans were moved now.`,
      });
      await loadAccounts();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Could not schedule Plus transfer',
        description: error instanceof Error ? error.message : 'Unexpected error',
      });
    } finally {
      setIsRunningMigration(false);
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
        icon={Ship}
        breadcrumb="Vessel accounts"
        title="Vessel accounts"
        description="See every vessel and manager, check the plan and next payment, change billing, and review seats from one page. Paid and cancelling counts exclude testing accounts."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Vessels', value: stats.vessels },
          { label: 'Paid plans', value: stats.paid },
          { label: 'Unmanaged', value: stats.unmanaged },
          { label: 'Cancelling', value: stats.cancelling },
        ].map((item) => (
          <div key={item.label} className="rounded-md border border-border bg-muted/30 px-4 py-3">
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p className="mt-1 font-mono text-2xl tabular-nums">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="rounded-md border border-border bg-muted/20 px-4 py-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-sm font-medium">Vessel Premium to SeaJourney Plus</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Preview active Vessel Premium accounts, then schedule SeaJourney Plus for the next
              renewal and email each manager that the subscription will change next month.
            </p>
            {migrationPreview ? (
              <p className="mt-2 text-sm">
                {migrationPreview.candidates} Premium accounts found. {migrationPreview.scheduled}{' '}
                paid plans can move at renewal, {migrationPreview.converted} complimentary plans can
                move now, {migrationPreview.skipped} skipped, {migrationPreview.failed} failed.
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void previewPremiumToPlus()}
              disabled={isPreviewingMigration || isRunningMigration}
            >
              {isPreviewingMigration ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Preview transfer
            </Button>
            <Button
              type="button"
              onClick={() => setConfirmMigration(true)}
              disabled={
                isRunningMigration ||
                !migrationPreview ||
                migrationPreview.scheduled + migrationPreview.converted === 0
              }
            >
              Schedule and email
            </Button>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Search vessel, manager, email…"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Select value={planFilter} onValueChange={setPlanFilter}>
          <SelectTrigger className="h-8 w-full text-xs lg:w-[200px]">
            <SelectValue placeholder="Plan" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All plans</SelectItem>
            {MANUAL_VESSEL_TIERS.map((tier) => (
              <SelectItem key={tier.value} value={tier.value}>
                {tier.label}
              </SelectItem>
            ))}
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
        <Select value={kindFilter} onValueChange={setKindFilter}>
          <SelectTrigger className="h-8 w-full text-xs lg:w-[180px]">
            <SelectValue placeholder="Show" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All rows</SelectItem>
            <SelectItem value="vessels">Vessels only</SelectItem>
            <SelectItem value="unmanaged">Unmanaged vessels</SelectItem>
            <SelectItem value="unlinked">Managers without a vessel</SelectItem>
          </SelectContent>
        </Select>
        <Select value={testingFilter} onValueChange={setTestingFilter}>
          <SelectTrigger className="h-8 w-full text-xs lg:w-[150px]">
            <SelectValue placeholder="Testing" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="hide">Hide testing</SelectItem>
            <SelectItem value="all">Any testing flag</SelectItem>
            <SelectItem value="only">Testing only</SelectItem>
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
              <TableHead>Vessel</TableHead>
              <TableHead>Manager</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Next payment</TableHead>
              <TableHead className="hidden md:table-cell">Seats at renewal</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={7} className="h-32 text-center text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading vessel accounts…
                  </span>
                </TableCell>
              </TableRow>
            ) : filteredRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-32 text-center text-sm text-muted-foreground">
                  No vessel accounts match these filters.
                </TableCell>
              </TableRow>
            ) : (
              filteredRows.map((row) => (
                <TableRow
                  key={row.key}
                  className="cursor-pointer"
                  onClick={() => setSelectedKey(row.key)}
                >
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="text-sm font-medium">{row.vesselName}</div>
                      {row.isTesting ? (
                        <span className="rounded border border-amber-500/40 px-1 text-[10px] text-amber-700">
                          Testing
                        </span>
                      ) : null}
                    </div>
                    {row.vesselId ? (
                      <div className="text-xs text-muted-foreground">
                        {row.isOfficial ? 'Official' : 'Unofficial'}
                      </div>
                    ) : (
                      <div className="text-xs text-amber-700">Manager without a vessel</div>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="text-sm">{row.managerName}</div>
                    <div className="truncate text-xs text-muted-foreground">{row.managerEmail}</div>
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
                  <TableCell className="hidden text-sm md:table-cell">
                    {row.billableSeats}
                    {row.grandfatheredSeats > 0 ? ` · ${row.grandfatheredSeats} included until renewal` : ''}
                  </TableCell>
                  <TableCell onClick={(event) => event.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={savingUserId === row.managerId}
                          aria-label="Manage vessel account"
                        >
                          {savingUserId === row.managerId ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <MoreHorizontal className="h-4 w-4" />
                          )}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setSelectedKey(row.key)}>
                          View details
                        </DropdownMenuItem>
                        {row.managerId ? (
                          <DropdownMenuItem asChild>
                            <Link href={`/dashboard/users/${row.managerId}`}>Open manager profile</Link>
                          </DropdownMenuItem>
                        ) : null}
                        {row.managerId ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled={!row.stripeSubscriptionId}
                              onClick={() => {
                                const account = toManageAccount(row);
                                if (account) setStripeAccount(account);
                              }}
                            >
                              Change Stripe plan
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => openManual(row)}>
                              Set plan manually
                            </DropdownMenuItem>
                          </>
                        ) : null}
                        {row.vesselId && row.managerId ? (
                          <DropdownMenuItem
                            className="text-destructive"
                            onClick={() => setUnlinkTarget(row)}
                          >
                            Remove managing account
                          </DropdownMenuItem>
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

      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelectedKey(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          {selected ? (
            <>
              <SheetHeader>
                <SheetTitle className="flex flex-wrap items-center gap-2">
                  {selected.vesselName}
                  {selected.isTesting ? (
                    <span className="rounded border border-amber-500/40 px-1.5 text-[10px] font-normal text-amber-700">
                      Testing
                    </span>
                  ) : null}
                </SheetTitle>
                <SheetDescription>
                  {selected.managerName} · {selected.managerEmail}
                </SheetDescription>
              </SheetHeader>
              <div className="mt-6 space-y-5">
                <dl className="grid grid-cols-2 gap-3 text-sm">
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
                    <dt className="text-xs text-muted-foreground">Assigned crew</dt>
                    <dd>{selected.totalCrewCount}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Billable seats at renewal</dt>
                    <dd>{selected.billableSeats}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Included until renewal</dt>
                    <dd>{selected.grandfatheredSeats}</dd>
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
                  {selected.managerId ? (
                    <>
                      <Button
                        size="sm"
                        disabled={!selected.stripeSubscriptionId}
                        onClick={() => {
                          const account = toManageAccount(selected);
                          if (account) setStripeAccount(account);
                        }}
                      >
                        <CreditCard className="mr-1.5 h-3.5 w-3.5" />
                        Change Stripe plan
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => openManual(selected)}>
                        Set plan manually
                      </Button>
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/dashboard/users/${selected.managerId}`}>
                          Open manager profile
                          <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    </>
                  ) : null}
                  {selected.vesselId && selected.managerId ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-destructive"
                      onClick={() => setUnlinkTarget(selected)}
                    >
                      <Unlink className="mr-1.5 h-3.5 w-3.5" />
                      Remove manager
                    </Button>
                  ) : null}
                </div>
                {selected.vesselId ? <AdminVesselSeatPanel vesselId={selected.vesselId} /> : null}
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

      <AlertDialog
        open={confirmMigration}
        onOpenChange={(open) => {
          if (!open && !isRunningMigration) setConfirmMigration(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Schedule SeaJourney Plus and email managers?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">
                Paid Vessel Premium subscriptions stay on the current price until the next renewal.
                From that date they move to SeaJourney Plus, including crew seat prices.
              </span>
              <span className="block">
                Each manager is emailed that the subscription will change on their renewal date.
                Complimentary Premium accounts with no Stripe subscription move to Plus now.
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRunningMigration}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRunningMigration}
              onClick={(event) => {
                event.preventDefault();
                void runPremiumToPlus();
              }}
            >
              {isRunningMigration ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Scheduling…
                </>
              ) : (
                'Schedule and email'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!unlinkTarget}
        onOpenChange={(open) => {
          if (!open && !isUnlinking) setUnlinkTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove managing account?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">
                This unlinks <strong>{unlinkTarget?.managerEmail}</strong> from{' '}
                <strong>{unlinkTarget?.vesselName}</strong>.
              </span>
              <span className="block">
                The vessel becomes unmanaged. That vessel account’s start date and active vessel
                are cleared, and its daily logs, passages, map data and assignments for this vessel
                are removed. Other crew data stays.
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isUnlinking}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isUnlinking}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void unlinkManager();
              }}
            >
              {isUnlinking ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Removing…
                </>
              ) : (
                'Remove manager'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

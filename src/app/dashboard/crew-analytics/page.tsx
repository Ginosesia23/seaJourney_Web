'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  differenceInDays,
  format,
  formatDistanceToNowStrict,
  isAfter,
  parse,
  startOfDay,
  subDays,
} from 'date-fns';
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Columns3,
  Loader2,
  LogIn,
  Mail,
  Radio,
  Search,
  Ship,
  Users,
  XCircle,
} from 'lucide-react';

import { StatePill } from '@/components/state-pill';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { useUser, useSupabase } from '@/supabase';
import { useDoc, useCollection } from '@/supabase/database';
import { excludeTestingAccounts } from '@/supabase/database/subscription-helpers';
import type { UserProfile, VesselAssignment, Vessel } from '@/lib/types';
import { cn } from '@/lib/utils';

type AssignmentFilter = 'all' | 'assigned' | 'unassigned';
type ActivityWindow = '7' | '14' | '30' | '90' | 'never' | 'any';
type TierFilter = 'all' | 'premium' | 'pro' | 'free' | 'limited' | 'other';
type SortKey =
  | 'lastLogin'
  | 'stateChanged'
  | 'name'
  | 'tier'
  | 'vessel';
type ViewMode = 'crew' | 'tiers' | 'vessels';

type ColumnId =
  | 'email'
  | 'role'
  | 'tier'
  | 'lastLogin'
  | 'latestState'
  | 'stateChanged'
  | 'vessel'
  | 'ais';

interface CrewAnalyticsRow {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  role: string;
  createdAt: string;
  subscriptionTier: string;
  subscriptionStatus: string | null;
  aisLiveTrackingEnabled: boolean;
  lastSignInAt: string | null;
  daysSinceLastLogin: number | null;
  lastAssignmentEndDate: string | null;
  daysSinceLastAssignment: number | null;
  hasActiveAssignment: boolean;
  activeVesselId: string | null;
  activeVesselName: string | null;
  todayState: string | null;
  todayStateKey: string | null;
  stateLastChangedAt: string | null;
}

interface VesselUsageRow {
  vesselId: string;
  vesselName: string;
  assignedCrew: number;
  activeLogins7d: number;
  activeLogins30d: number;
  neverLoggedIn: number;
  lastCrewLoginAt: string | null;
  lastStateChangeAt: string | null;
}

interface TierUsageRow {
  tierKey: string;
  label: string;
  total: number;
  active7d: number;
  active30d: number;
  inactive: number;
  never: number;
  assigned: number;
}

const DEFAULT_COLUMNS: ColumnId[] = [
  'email',
  'tier',
  'lastLogin',
  'latestState',
  'stateChanged',
  'vessel',
];

const COLUMN_OPTIONS: Array<{ id: ColumnId; label: string }> = [
  { id: 'email', label: 'Email' },
  { id: 'role', label: 'Role' },
  { id: 'tier', label: 'Plan' },
  { id: 'lastLogin', label: 'Last login' },
  { id: 'latestState', label: 'Latest state' },
  { id: 'stateChanged', label: 'State changed' },
  { id: 'vessel', label: 'Vessel' },
  { id: 'ais', label: 'AIS tracking' },
];

const STATE_LABELS: Record<string, string> = {
  underway: 'Underway',
  'at-anchor': 'At anchor',
  'in-port': 'Moored',
  'on-leave': 'On leave',
  'in-yard': 'In yard',
};

function tierBucket(raw: string | null | undefined): TierFilter {
  const t = (raw || '').toLowerCase();
  if (t === 'premium') return 'premium';
  if (t === 'pro' || t === 'professional') return 'pro';
  if (t === 'crew_limited' || t === 'vessel_linked') return 'limited';
  if (!t || t === 'free' || t === 'basic' || t === 'crew') return 'free';
  return 'other';
}

function tierLabel(raw: string | null | undefined): string {
  const t = (raw || '').toLowerCase();
  if (t === 'premium') return 'Crew Paid';
  if (t === 'pro' || t === 'professional') return 'Crew Professional (grandfathered)';
  if (t === 'crew_limited') return 'Crew Limited';
  if (t === 'vessel_linked') return 'Vessel linked';
  if (!t || t === 'free' || t === 'basic' || t === 'crew') return 'Free / Basic';
  return raw || 'Other';
}

function displayName(row: Pick<CrewAnalyticsRow, 'firstName' | 'lastName' | 'username'>) {
  return `${row.firstName} ${row.lastName}`.trim() || row.username || '—';
}

function relativeOrDash(iso: string | null): string {
  if (!iso) return '—';
  try {
    return formatDistanceToNowStrict(new Date(iso), { addSuffix: true });
  } catch {
    return '—';
  }
}

function absoluteOrDash(iso: string | null): string {
  if (!iso) return '—';
  try {
    return format(new Date(iso), 'd MMM yyyy · HH:mm');
  } catch {
    return '—';
  }
}

export default function CrewAnalyticsPage() {
  const { user } = useUser();
  const { supabase } = useSupabase();
  const router = useRouter();
  const { toast } = useToast();

  const [rows, setRows] = useState<CrewAnalyticsRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [assignmentFilter, setAssignmentFilter] =
    useState<AssignmentFilter>('all');
  const [activityWindow, setActivityWindow] = useState<ActivityWindow>('any');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [sortBy, setSortBy] = useState<SortKey>('lastLogin');
  const [viewMode, setViewMode] = useState<ViewMode>('crew');
  const [visibleColumns, setVisibleColumns] = useState<ColumnId[]>(DEFAULT_COLUMNS);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [sendingReminderIds, setSendingReminderIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [bulkReminderSending, setBulkReminderSending] = useState(false);

  const { data: allVessels } = useCollection<Vessel>('vessels');
  const { data: userProfileRaw, isLoading: isLoadingProfile } =
    useDoc<UserProfile>('users', user?.id);

  const userProfile = useMemo(() => {
    if (!userProfileRaw) return null;
    const role =
      (userProfileRaw as { role?: string }).role || userProfileRaw.role || 'crew';
    return { ...userProfileRaw, role } as UserProfile;
  }, [userProfileRaw]);

  const isAdmin = userProfile?.role === 'admin';

  useEffect(() => {
    if (!isLoadingProfile && userProfile && !isAdmin) {
      router.push('/dashboard');
    }
  }, [isAdmin, isLoadingProfile, userProfile, router]);

  useEffect(() => {
    if (!isAdmin || !user?.id) {
      setIsLoading(false);
      return;
    }

    const fetchCrewAnalytics = async () => {
      setIsLoading(true);
      try {
        const { data: allCrewRaw, error: crewError } = await supabase
          .from('users')
          .select(
            'id, first_name, last_name, username, email, role, created_at, active_vessel_id, is_testing, last_sign_in_at, subscription_tier, subscription_status, ais_live_tracking_enabled',
          )
          .in('role', ['crew', 'captain'])
          .order('created_at', { ascending: false });

        if (crewError) {
          console.error('[CREW ANALYTICS] Error fetching crew:', crewError);
          setRows([]);
          setIsLoading(false);
          return;
        }

        const allCrew = excludeTestingAccounts(allCrewRaw);
        const crewUserIds = (allCrew || []).map((c) => c.id as string);

        let allAssignments: VesselAssignment[] = [];
        if (crewUserIds.length > 0) {
          const { data: assignmentsData, error: assignmentsError } =
            await supabase
              .from('vessel_assignments')
              .select('*')
              .in('user_id', crewUserIds)
              .order('start_date', { ascending: false });

          if (assignmentsError) {
            console.error(
              '[CREW ANALYTICS] Error fetching assignments:',
              assignmentsError,
            );
          } else {
            allAssignments = (assignmentsData || []).map((assignment: Record<string, unknown>) => ({
              id: String(assignment.id),
              userId: String(assignment.user_id),
              vesselId: String(assignment.vessel_id),
              startDate: String(assignment.start_date),
              endDate: (assignment.end_date as string) || null,
              position: (assignment.position as string) || null,
              onboard: Boolean(assignment.onboard),
              createdAt: assignment.created_at
                ? new Date(String(assignment.created_at)).toISOString()
                : new Date().toISOString(),
              updatedAt: assignment.updated_at
                ? new Date(String(assignment.updated_at)).toISOString()
                : new Date().toISOString(),
            }));
          }
        }

        const assignmentsByUser = new Map<string, VesselAssignment[]>();
        for (const assignment of allAssignments) {
          if (!assignmentsByUser.has(assignment.userId)) {
            assignmentsByUser.set(assignment.userId, []);
          }
          assignmentsByUser.get(assignment.userId)!.push(assignment);
        }

        const latestStateByUser = new Map<string, string>();
        const latestStateKeyByUser = new Map<string, string>();
        const stateLastChangedByUser = new Map<string, string>();
        if (crewUserIds.length > 0) {
          // Chunk to avoid oversized IN filters / row caps.
          const chunkSize = 200;
          for (let i = 0; i < crewUserIds.length; i += chunkSize) {
            const chunk = crewUserIds.slice(i, i + chunkSize);
            const { data: logs } = await supabase
              .from('daily_state_logs')
              .select('user_id, state, date, updated_at, created_at')
              .in('user_id', chunk)
              .order('date', { ascending: false })
              .limit(Math.max(1500, chunk.length * 20));

            for (const log of logs || []) {
              const uid = String((log as { user_id: string }).user_id);
              if (latestStateByUser.has(uid)) continue;
              const state = (log as { state?: string }).state || '';
              latestStateByUser.set(uid, STATE_LABELS[state] || state || '—');
              if (state) latestStateKeyByUser.set(uid, state);
              const lastChanged =
                (log as { updated_at?: string }).updated_at ||
                (log as { created_at?: string }).created_at;
              if (lastChanged) {
                stateLastChangedByUser.set(uid, String(lastChanged));
              }
            }
          }
        }

        const today = startOfDay(new Date());
        const crewData: CrewAnalyticsRow[] = (allCrew || []).map((crewMember) => {
          const id = String(crewMember.id);
          const userAssignments = assignmentsByUser.get(id) || [];
          const activeAssignments = userAssignments.filter((a) => {
            const endDate = a.endDate;
            if (!endDate) return true;
            try {
              const parsedEndDate = parse(endDate, 'yyyy-MM-dd', new Date());
              return (
                isAfter(parsedEndDate, today) ||
                parsedEndDate.getTime() === today.getTime()
              );
            } catch {
              return false;
            }
          });
          const hasActiveAssignment = activeAssignments.length > 0;
          const activeAssignment = activeAssignments.sort((a, b) => {
            const dateA = parse(a.startDate, 'yyyy-MM-dd', new Date());
            const dateB = parse(b.startDate, 'yyyy-MM-dd', new Date());
            return dateB.getTime() - dateA.getTime();
          })[0];
          const activeVesselId = activeAssignment?.vesselId || null;
          let activeVesselName: string | null = null;
          if (activeVesselId && allVessels) {
            activeVesselName =
              allVessels.find((v) => v.id === activeVesselId)?.name || null;
          }

          const assignmentsWithEndDate = userAssignments
            .filter((a) => a.endDate)
            .sort((a, b) => {
              const dateA = parse(a.endDate!, 'yyyy-MM-dd', new Date());
              const dateB = parse(b.endDate!, 'yyyy-MM-dd', new Date());
              return dateB.getTime() - dateA.getTime();
            });
          const lastAssignmentEndDate =
            assignmentsWithEndDate[0]?.endDate ?? null;

          let daysSinceLastAssignment: number | null = null;
          if (lastAssignmentEndDate) {
            const endDate = parse(lastAssignmentEndDate, 'yyyy-MM-dd', new Date());
            daysSinceLastAssignment = differenceInDays(today, endDate);
          } else if (userAssignments.length === 0) {
            daysSinceLastAssignment = differenceInDays(
              today,
              new Date(String(crewMember.created_at)),
            );
          }

          const lastSignInAt = (crewMember.last_sign_in_at as string) || null;
          let daysSinceLastLogin: number | null = null;
          if (lastSignInAt) {
            daysSinceLastLogin = differenceInDays(today, new Date(lastSignInAt));
          }

          return {
            id,
            firstName: (crewMember.first_name as string) || '',
            lastName: (crewMember.last_name as string) || '',
            username: (crewMember.username as string) || '',
            email: (crewMember.email as string) || '',
            role: (crewMember.role as string) || 'crew',
            createdAt: String(crewMember.created_at),
            subscriptionTier: String(crewMember.subscription_tier || 'free'),
            subscriptionStatus: (crewMember.subscription_status as string) || null,
            aisLiveTrackingEnabled: crewMember.ais_live_tracking_enabled === true,
            lastSignInAt,
            daysSinceLastLogin,
            lastAssignmentEndDate,
            daysSinceLastAssignment,
            hasActiveAssignment,
            activeVesselId,
            activeVesselName,
            todayState: latestStateByUser.get(id) ?? null,
            todayStateKey: latestStateKeyByUser.get(id) ?? null,
            stateLastChangedAt: stateLastChangedByUser.get(id) ?? null,
          };
        });

        setRows(crewData);
      } catch (error) {
        console.error('[CREW ANALYTICS] Error fetching analytics:', error);
        setRows([]);
      } finally {
        setIsLoading(false);
      }
    };

    void fetchCrewAnalytics();
  }, [isAdmin, user?.id, supabase, allVessels]);

  const filteredCrew = useMemo(() => {
    let list = [...rows];

    if (assignmentFilter === 'assigned') {
      list = list.filter((c) => c.hasActiveAssignment);
    } else if (assignmentFilter === 'unassigned') {
      list = list.filter((c) => !c.hasActiveAssignment);
    }

    if (tierFilter !== 'all') {
      list = list.filter((c) => tierBucket(c.subscriptionTier) === tierFilter);
    }

    if (activityWindow === 'never') {
      list = list.filter((c) => !c.lastSignInAt);
    } else if (activityWindow !== 'any') {
      const days = Number(activityWindow);
      list = list.filter(
        (c) =>
          c.daysSinceLastLogin != null && c.daysSinceLastLogin <= days,
      );
    }

    if (searchTerm.trim()) {
      const search = searchTerm.toLowerCase();
      list = list.filter(
        (crew) =>
          crew.firstName.toLowerCase().includes(search) ||
          crew.lastName.toLowerCase().includes(search) ||
          crew.username.toLowerCase().includes(search) ||
          crew.email.toLowerCase().includes(search) ||
          crew.subscriptionTier.toLowerCase().includes(search) ||
          (crew.activeVesselName &&
            crew.activeVesselName.toLowerCase().includes(search)),
      );
    }

    list.sort((a, b) => {
      if (sortBy === 'name') {
        return displayName(a).localeCompare(displayName(b));
      }
      if (sortBy === 'tier') {
        return tierLabel(a.subscriptionTier).localeCompare(
          tierLabel(b.subscriptionTier),
        );
      }
      if (sortBy === 'vessel') {
        return (a.activeVesselName || '').localeCompare(b.activeVesselName || '');
      }
      if (sortBy === 'stateChanged') {
        const aT = a.stateLastChangedAt
          ? Date.parse(a.stateLastChangedAt)
          : 0;
        const bT = b.stateLastChangedAt
          ? Date.parse(b.stateLastChangedAt)
          : 0;
        return bT - aT;
      }
      // lastLogin default
      if (!a.lastSignInAt && !b.lastSignInAt) return 0;
      if (!a.lastSignInAt) return 1;
      if (!b.lastSignInAt) return -1;
      return Date.parse(b.lastSignInAt) - Date.parse(a.lastSignInAt);
    });

    return list;
  }, [
    rows,
    assignmentFilter,
    tierFilter,
    activityWindow,
    searchTerm,
    sortBy,
  ]);

  const neverSignedInVisible = useMemo(
    () => filteredCrew.filter((c) => !c.lastSignInAt && Boolean(c.email)),
    [filteredCrew],
  );

  const sendSetupReminders = useCallback(
    async (userIds: string[]) => {
      const ids = Array.from(new Set(userIds.filter(Boolean)));
      if (ids.length === 0) return;

      setSendingReminderIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.add(id));
        return next;
      });
      if (ids.length > 1) setBulkReminderSending(true);

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const token = session?.access_token;
        const res = await fetch('/api/admin/crew-analytics/setup-reminder', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(
            ids.length === 1 ? { userId: ids[0] } : { userIds: ids },
          ),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof json?.error === 'string' ? json.error : 'Failed to send email',
          );
        }

        const sentCount = Number(json.sentCount || 0);
        const skippedCount = Number(json.skippedCount || 0);
        const failedCount = Number(json.failedCount || 0);

        if (sentCount > 0 && failedCount === 0) {
          toast({
            title:
              sentCount === 1
                ? 'Setup reminder sent'
                : `${sentCount} setup reminders sent`,
            description:
              skippedCount > 0
                ? `${skippedCount} skipped (already signed in or missing email).`
                : 'They were asked to finish setting up their account.',
          });
        } else if (sentCount > 0) {
          toast({
            title: `${sentCount} sent, ${failedCount} failed`,
            description:
              skippedCount > 0 ? `${skippedCount} skipped.` : undefined,
            variant: 'destructive',
          });
        } else {
          toast({
            title: 'No emails sent',
            description:
              skippedCount > 0
                ? 'All selected accounts were skipped (already signed in, testing, or no email).'
                : 'Nothing to send.',
            variant: 'destructive',
          });
        }
      } catch (err) {
        toast({
          title: 'Could not send reminder',
          description:
            err instanceof Error ? err.message : 'Something went wrong',
          variant: 'destructive',
        });
      } finally {
        setSendingReminderIds((prev) => {
          const next = new Set(prev);
          ids.forEach((id) => next.delete(id));
          return next;
        });
        setBulkReminderSending(false);
      }
    },
    [supabase, toast],
  );

  const stats = useMemo(() => {
    const total = rows.length;
    const withActiveVessels = rows.filter((c) => c.hasActiveAssignment).length;
    const neverLoggedIn = rows.filter((c) => !c.lastSignInAt).length;
    const active7d = rows.filter(
      (c) => c.daysSinceLastLogin != null && c.daysSinceLastLogin <= 7,
    ).length;
    const active30d = rows.filter(
      (c) => c.daysSinceLastLogin != null && c.daysSinceLastLogin <= 30,
    ).length;
    const stateChanged7d = rows.filter((c) => {
      if (!c.stateLastChangedAt) return false;
      return Date.parse(c.stateLastChangedAt) >= subDays(new Date(), 7).getTime();
    }).length;
    const aisOn = rows.filter((c) => c.aisLiveTrackingEnabled).length;

    return {
      total,
      withActiveVessels,
      neverLoggedIn,
      active7d,
      active30d,
      stateChanged7d,
      aisOn,
    };
  }, [rows]);

  const tierUsage = useMemo((): TierUsageRow[] => {
    const map = new Map<string, TierUsageRow>();
    for (const row of rows) {
      const key = tierBucket(row.subscriptionTier);
      const label = tierLabel(row.subscriptionTier);
      if (!map.has(key)) {
        map.set(key, {
          tierKey: key,
          label,
          total: 0,
          active7d: 0,
          active30d: 0,
          inactive: 0,
          never: 0,
          assigned: 0,
        });
      }
      const bucket = map.get(key)!;
      bucket.total += 1;
      if (row.hasActiveAssignment) bucket.assigned += 1;
      if (!row.lastSignInAt) bucket.never += 1;
      else if (row.daysSinceLastLogin != null && row.daysSinceLastLogin <= 7) {
        bucket.active7d += 1;
      } else if (row.daysSinceLastLogin != null && row.daysSinceLastLogin <= 30) {
        bucket.active30d += 1;
      } else {
        bucket.inactive += 1;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [rows]);

  const vesselUsage = useMemo((): VesselUsageRow[] => {
    const map = new Map<string, VesselUsageRow>();
    for (const row of rows) {
      if (!row.hasActiveAssignment || !row.activeVesselId) continue;
      const id = row.activeVesselId;
      if (!map.has(id)) {
        map.set(id, {
          vesselId: id,
          vesselName: row.activeVesselName || `Vessel ${id.slice(0, 8)}…`,
          assignedCrew: 0,
          activeLogins7d: 0,
          activeLogins30d: 0,
          neverLoggedIn: 0,
          lastCrewLoginAt: null,
          lastStateChangeAt: null,
        });
      }
      const v = map.get(id)!;
      v.assignedCrew += 1;
      if (!row.lastSignInAt) v.neverLoggedIn += 1;
      if (row.daysSinceLastLogin != null && row.daysSinceLastLogin <= 7) {
        v.activeLogins7d += 1;
      }
      if (row.daysSinceLastLogin != null && row.daysSinceLastLogin <= 30) {
        v.activeLogins30d += 1;
      }
      if (
        row.lastSignInAt &&
        (!v.lastCrewLoginAt ||
          Date.parse(row.lastSignInAt) > Date.parse(v.lastCrewLoginAt))
      ) {
        v.lastCrewLoginAt = row.lastSignInAt;
      }
      if (
        row.stateLastChangedAt &&
        (!v.lastStateChangeAt ||
          Date.parse(row.stateLastChangedAt) >
            Date.parse(v.lastStateChangeAt))
      ) {
        v.lastStateChangeAt = row.stateLastChangedAt;
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.activeLogins7d - a.activeLogins7d || b.assignedCrew - a.assignedCrew,
    );
  }, [rows]);

  const toggleColumn = (id: ColumnId) => {
    setVisibleColumns((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id],
    );
  };

  const colVisible = (id: ColumnId) => visibleColumns.includes(id);
  const tableColSpan = 2 + visibleColumns.length; // name + open + visible

  if (isLoadingProfile) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-20 rounded-md" />
          ))}
        </div>
      </div>
    );
  }

  if (!isAdmin) return null;

  const assignmentTabs: Array<{
    id: AssignmentFilter;
    label: string;
    count: number;
  }> = [
    { id: 'all', label: 'All', count: stats.total },
    { id: 'assigned', label: 'Assigned', count: stats.withActiveVessels },
    {
      id: 'unassigned',
      label: 'Unassigned',
      count: stats.total - stats.withActiveVessels,
    },
  ];

  const viewTabs: Array<{ id: ViewMode; label: string }> = [
    { id: 'crew', label: 'Crew' },
    { id: 'tiers', label: 'By plan' },
    { id: 'vessels', label: 'By vessel' },
  ];

  const statTiles = [
    {
      label: 'Active 7d',
      value: stats.active7d,
      hint: 'Opened / signed in last 7 days',
      icon: LogIn,
      tone: 'emerald' as const,
    },
    {
      label: 'Active 30d',
      value: stats.active30d,
      hint: 'Signed in last 30 days',
      icon: Calendar,
      tone: 'sky' as const,
    },
    {
      label: 'Never signed in',
      value: stats.neverLoggedIn,
      hint: 'No last_sign_in_at yet',
      icon: XCircle,
      tone: 'amber' as const,
    },
    {
      label: 'State changed 7d',
      value: stats.stateChanged7d,
      hint: 'Logged a daily state this week',
      icon: CheckCircle2,
      tone: 'default' as const,
    },
    {
      label: 'On vessels',
      value: stats.withActiveVessels,
      hint: 'Active assignment now',
      icon: Ship,
      tone: 'default' as const,
    },
    {
      label: 'AIS tracking on',
      value: stats.aisOn,
      hint: 'Live AIS enabled',
      icon: Radio,
      tone: 'sky' as const,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5" />
            <span>Platform</span>
            <span className="text-border">/</span>
            <span className="text-foreground">Crew analytics</span>
          </div>
          <h1 className="text-xl font-medium tracking-tight text-foreground">
            Crew analytics
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Who is using SeaJourney — last login, state changes, plans, and
            vessels. Testing accounts excluded.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5">
          {viewTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={cn(
                'inline-flex h-7 items-center rounded-[5px] px-2.5 text-xs transition-colors',
                viewMode === tab.id
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {statTiles.map((tile) => {
          const Icon = tile.icon;
          const isNeverTile = tile.label === 'Never signed in';
          return (
            <div
              key={tile.label}
              role={isNeverTile ? 'button' : undefined}
              tabIndex={isNeverTile ? 0 : undefined}
              onClick={
                isNeverTile
                  ? () => {
                      setViewMode('crew');
                      setActivityWindow('never');
                    }
                  : undefined
              }
              onKeyDown={
                isNeverTile
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setViewMode('crew');
                        setActivityWindow('never');
                      }
                    }
                  : undefined
              }
              className={cn(
                'overflow-hidden rounded-md border border-border bg-background',
                isNeverTile &&
                  'cursor-pointer transition-colors hover:border-amber-500/40',
                isNeverTile &&
                  activityWindow === 'never' &&
                  'border-amber-500/50 ring-1 ring-amber-500/20',
              )}
            >
              <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-2">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {tile.label}
                </span>
                <Icon className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <div className="px-3 py-3">
                {isLoading ? (
                  <Skeleton className="h-7 w-12" />
                ) : (
                  <div
                    className={cn(
                      'font-mono text-2xl font-medium tabular-nums tracking-tight',
                      tile.tone === 'emerald' && 'text-emerald-600',
                      tile.tone === 'amber' && 'text-amber-600',
                      tile.tone === 'sky' && 'text-sky-600',
                      tile.tone === 'default' && 'text-foreground',
                    )}
                  >
                    {tile.value}
                  </div>
                )}
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {tile.hint}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {viewMode === 'crew' ? (
        <>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-muted/40 p-0.5">
                {assignmentTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAssignmentFilter(tab.id)}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-xs transition-colors',
                      assignmentFilter === tab.id
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {tab.label}
                    <span className="rounded px-1 font-mono text-[10px] tabular-nums text-muted-foreground">
                      {tab.count}
                    </span>
                  </button>
                ))}
              </div>

              <div className="relative w-full lg:w-72">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search name, email, vessel, plan…"
                  className="h-8 rounded-md border-border bg-background pl-8 text-xs shadow-none"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <Select
                value={activityWindow}
                onValueChange={(v) => setActivityWindow(v as ActivityWindow)}
              >
                <SelectTrigger className="h-8 w-full rounded-md border-border text-xs sm:w-[190px]">
                  <SelectValue placeholder="Activity window" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any" className="text-xs">
                    Opened: any time
                  </SelectItem>
                  <SelectItem value="7" className="text-xs">
                    Opened in last 7 days
                  </SelectItem>
                  <SelectItem value="14" className="text-xs">
                    Opened in last 14 days
                  </SelectItem>
                  <SelectItem value="30" className="text-xs">
                    Opened in last 30 days
                  </SelectItem>
                  <SelectItem value="90" className="text-xs">
                    Opened in last 90 days
                  </SelectItem>
                  <SelectItem value="never" className="text-xs">
                    Never signed in
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={tierFilter}
                onValueChange={(v) => setTierFilter(v as TierFilter)}
              >
                <SelectTrigger className="h-8 w-full rounded-md border-border text-xs sm:w-[170px]">
                  <SelectValue placeholder="Plan" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">
                    All plans
                  </SelectItem>
                  <SelectItem value="premium" className="text-xs">
                    Crew Paid
                  </SelectItem>
                  <SelectItem value="pro" className="text-xs">
                    Crew Professional (grandfathered)
                  </SelectItem>
                  <SelectItem value="free" className="text-xs">
                    Free / Basic
                  </SelectItem>
                  <SelectItem value="limited" className="text-xs">
                    Limited / linked
                  </SelectItem>
                  <SelectItem value="other" className="text-xs">
                    Other
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={sortBy}
                onValueChange={(v) => setSortBy(v as SortKey)}
              >
                <SelectTrigger className="h-8 w-full rounded-md border-border text-xs sm:w-[180px]">
                  <SelectValue placeholder="Sort" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="lastLogin" className="text-xs">
                    Sort: last login
                  </SelectItem>
                  <SelectItem value="stateChanged" className="text-xs">
                    Sort: state changed
                  </SelectItem>
                  <SelectItem value="name" className="text-xs">
                    Sort: name
                  </SelectItem>
                  <SelectItem value="tier" className="text-xs">
                    Sort: plan
                  </SelectItem>
                  <SelectItem value="vessel" className="text-xs">
                    Sort: vessel
                  </SelectItem>
                </SelectContent>
              </Select>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setColumnsOpen((o) => !o)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  <Columns3 className="h-3.5 w-3.5" />
                  Columns
                </button>
                {columnsOpen ? (
                  <div className="absolute left-0 z-20 mt-1 w-48 rounded-md border border-border bg-background p-2 shadow-md">
                    {COLUMN_OPTIONS.map((col) => (
                      <label
                        key={col.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1.5 text-xs hover:bg-muted/60"
                      >
                        <input
                          type="checkbox"
                          checked={colVisible(col.id)}
                          onChange={() => toggleColumn(col.id)}
                          className="h-3.5 w-3.5 rounded border-border"
                        />
                        {col.label}
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>

              {activityWindow === 'never' && neverSignedInVisible.length > 0 ? (
                <button
                  type="button"
                  disabled={bulkReminderSending}
                  onClick={() =>
                    void sendSetupReminders(
                      neverSignedInVisible.slice(0, 50).map((c) => c.id),
                    )
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 text-xs text-amber-800 hover:bg-amber-500/15 disabled:opacity-60 dark:text-amber-300"
                >
                  {bulkReminderSending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Mail className="h-3.5 w-3.5" />
                  )}
                  Email all never signed in
                  <span className="font-mono tabular-nums">
                    ({Math.min(neverSignedInVisible.length, 50)})
                  </span>
                </button>
              ) : null}

              <p className="text-xs text-muted-foreground sm:ml-auto">
                <span className="font-mono tabular-nums">
                  {filteredCrew.length}
                </span>
                {' of '}
                <span className="font-mono tabular-nums">{rows.length}</span>
                {' shown'}
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-md border border-border bg-muted/40">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                      Name
                    </TableHead>
                    {colVisible('email') ? (
                      <TableHead className="hidden h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground md:table-cell">
                        Email
                      </TableHead>
                    ) : null}
                    {colVisible('role') ? (
                      <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                        Role
                      </TableHead>
                    ) : null}
                    {colVisible('tier') ? (
                      <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                        Plan
                      </TableHead>
                    ) : null}
                    {colVisible('lastLogin') ? (
                      <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                        Last login
                      </TableHead>
                    ) : null}
                    {colVisible('latestState') ? (
                      <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                        Latest state
                      </TableHead>
                    ) : null}
                    {colVisible('stateChanged') ? (
                      <TableHead className="hidden h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground lg:table-cell">
                        State changed
                      </TableHead>
                    ) : null}
                    {colVisible('vessel') ? (
                      <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                        Vessel
                      </TableHead>
                    ) : null}
                    {colVisible('ais') ? (
                      <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                        AIS
                      </TableHead>
                    ) : null}
                    <TableHead
                      className="h-9 w-[88px] bg-muted/40 text-right text-[11px] font-normal text-muted-foreground"
                      aria-label="Actions"
                    />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow className="hover:bg-transparent">
                      <TableCell
                        colSpan={tableColSpan}
                        className="h-36 bg-background"
                      >
                        <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Loading crew analytics…
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : filteredCrew.length === 0 ? (
                    <TableRow className="hover:bg-transparent">
                      <TableCell
                        colSpan={tableColSpan}
                        className="h-36 bg-background"
                      >
                        <div className="flex flex-col items-center justify-center gap-1 text-center">
                          <p className="text-sm text-foreground">No crew found</p>
                          <p className="text-xs text-muted-foreground">
                            Try another activity window, plan, or search.
                          </p>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredCrew.map((crew) => (
                      <TableRow
                        key={crew.id}
                        className="cursor-pointer border-border bg-background hover:bg-muted/40"
                        onClick={() =>
                          router.push(`/dashboard/users/${crew.id}`)
                        }
                      >
                        <TableCell className="py-2.5 align-middle">
                          <div className="min-w-0 max-w-[200px]">
                            <span className="truncate text-sm text-foreground">
                              {displayName(crew)}
                            </span>
                            {crew.username ? (
                              <div className="truncate font-mono text-[11px] text-muted-foreground">
                                @{crew.username}
                              </div>
                            ) : null}
                          </div>
                        </TableCell>
                        {colVisible('email') ? (
                          <TableCell className="hidden py-2.5 align-middle md:table-cell">
                            <span className="inline-flex max-w-[200px] items-center gap-1.5 truncate text-xs">
                              <Mail className="h-3 w-3 shrink-0 text-muted-foreground" />
                              <span className="truncate">{crew.email || '—'}</span>
                            </span>
                          </TableCell>
                        ) : null}
                        {colVisible('role') ? (
                          <TableCell className="py-2.5 align-middle">
                            <span
                              className={cn(
                                'rounded border px-1.5 py-0.5 text-[10px] capitalize',
                                crew.role === 'captain'
                                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400'
                                  : 'border-border bg-muted/60 text-muted-foreground',
                              )}
                            >
                              {crew.role}
                            </span>
                          </TableCell>
                        ) : null}
                        {colVisible('tier') ? (
                          <TableCell className="py-2.5 align-middle">
                            <span className="text-xs text-foreground">
                              {tierLabel(crew.subscriptionTier)}
                            </span>
                          </TableCell>
                        ) : null}
                        {colVisible('lastLogin') ? (
                          <TableCell className="py-2.5 align-middle">
                            {crew.lastSignInAt ? (
                              <div className="min-w-0">
                                <p className="text-xs text-foreground">
                                  {relativeOrDash(crew.lastSignInAt)}
                                </p>
                                <p
                                  className="truncate font-mono text-[10px] text-muted-foreground"
                                  title={absoluteOrDash(crew.lastSignInAt)}
                                >
                                  {absoluteOrDash(crew.lastSignInAt)}
                                </p>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                                <AlertCircle className="h-3 w-3" />
                                Never
                              </span>
                            )}
                          </TableCell>
                        ) : null}
                        {colVisible('latestState') ? (
                          <TableCell className="py-2.5 align-middle">
                            {crew.todayStateKey ? (
                              <StatePill
                                stateKey={crew.todayStateKey}
                                label={crew.todayState}
                              />
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                —
                              </span>
                            )}
                          </TableCell>
                        ) : null}
                        {colVisible('stateChanged') ? (
                          <TableCell className="hidden py-2.5 align-middle lg:table-cell">
                            <div className="min-w-0">
                              <p className="text-xs text-foreground">
                                {relativeOrDash(crew.stateLastChangedAt)}
                              </p>
                              <p className="font-mono text-[10px] text-muted-foreground">
                                {absoluteOrDash(crew.stateLastChangedAt)}
                              </p>
                            </div>
                          </TableCell>
                        ) : null}
                        {colVisible('vessel') ? (
                          <TableCell className="py-2.5 align-middle">
                            {crew.hasActiveAssignment && crew.activeVesselName ? (
                              <span className="inline-flex max-w-[180px] items-center gap-1.5 truncate text-xs">
                                <Ship className="h-3 w-3 shrink-0 text-emerald-600" />
                                <span className="truncate">
                                  {crew.activeVesselName}
                                </span>
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                Not assigned
                              </span>
                            )}
                          </TableCell>
                        ) : null}
                        {colVisible('ais') ? (
                          <TableCell className="py-2.5 align-middle">
                            <span
                              className={cn(
                                'text-[11px]',
                                crew.aisLiveTrackingEnabled
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-muted-foreground',
                              )}
                            >
                              {crew.aisLiveTrackingEnabled ? 'On' : 'Off'}
                            </span>
                          </TableCell>
                        ) : null}
                        <TableCell className="py-2.5 text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-0.5">
                            {!crew.lastSignInAt && crew.email ? (
                              <button
                                type="button"
                                title="Send setup reminder email"
                                aria-label="Send setup reminder email"
                                disabled={sendingReminderIds.has(crew.id)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void sendSetupReminders([crew.id]);
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-amber-700 hover:bg-amber-500/10 disabled:opacity-60 dark:text-amber-400"
                              >
                                {sendingReminderIds.has(crew.id) ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Mail className="h-3.5 w-3.5" />
                                )}
                                <span className="hidden text-[10px] sm:inline">
                                  Email
                                </span>
                              </button>
                            ) : null}
                            <Link
                              href={`/dashboard/users/${crew.id}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                              onClick={(e) => e.stopPropagation()}
                              aria-label="Open user profile"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </Link>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        </>
      ) : null}

      {viewMode === 'tiers' ? (
        <div className="overflow-hidden rounded-md border border-border bg-muted/40">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                  Plan
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Total
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Active 7d
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Active 30d
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Inactive
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Never
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  On vessel
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-28 bg-background text-center text-sm text-muted-foreground">
                    <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
                    Loading…
                  </TableCell>
                </TableRow>
              ) : (
                tierUsage.map((t) => (
                  <TableRow
                    key={t.tierKey}
                    className="cursor-pointer border-border bg-background hover:bg-muted/40"
                    onClick={() => {
                      setViewMode('crew');
                      setTierFilter(t.tierKey as TierFilter);
                      setActivityWindow('any');
                    }}
                  >
                    <TableCell className="py-2.5 text-sm">{t.label}</TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums">
                      {t.total}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                      {t.active7d}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums text-sky-700 dark:text-sky-400">
                      {t.active30d}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {t.inactive}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400">
                      {t.never}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums">
                      {t.assigned}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <p className="border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
            Click a plan to open the crew list filtered to that tier.
          </p>
        </div>
      ) : null}

      {viewMode === 'vessels' ? (
        <div className="overflow-hidden rounded-md border border-border bg-muted/40">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground">
                  Vessel
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Assigned
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Active 7d
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Active 30d
                </TableHead>
                <TableHead className="h-9 bg-muted/40 text-right text-[11px] font-normal text-muted-foreground">
                  Never
                </TableHead>
                <TableHead className="hidden h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground md:table-cell">
                  Last crew login
                </TableHead>
                <TableHead className="hidden h-9 bg-muted/40 text-[11px] font-normal text-muted-foreground lg:table-cell">
                  Last state change
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-28 bg-background text-center text-sm text-muted-foreground">
                    <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
                    Loading…
                  </TableCell>
                </TableRow>
              ) : vesselUsage.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-28 bg-background text-center text-sm text-muted-foreground">
                    No vessels with assigned crew.
                  </TableCell>
                </TableRow>
              ) : (
                vesselUsage.map((v) => (
                  <TableRow
                    key={v.vesselId}
                    className="cursor-pointer border-border bg-background hover:bg-muted/40"
                    onClick={() => {
                      setViewMode('crew');
                      setAssignmentFilter('assigned');
                      setSearchTerm(v.vesselName);
                    }}
                  >
                    <TableCell className="py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-sm">
                        <Ship className="h-3.5 w-3.5 text-muted-foreground" />
                        {v.vesselName}
                      </span>
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums">
                      {v.assignedCrew}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                      {v.activeLogins7d}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums text-sky-700 dark:text-sky-400">
                      {v.activeLogins30d}
                    </TableCell>
                    <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400">
                      {v.neverLoggedIn}
                    </TableCell>
                    <TableCell className="hidden py-2.5 text-xs text-muted-foreground md:table-cell">
                      {relativeOrDash(v.lastCrewLoginAt)}
                    </TableCell>
                    <TableCell className="hidden py-2.5 text-xs text-muted-foreground lg:table-cell">
                      {relativeOrDash(v.lastStateChangeAt)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <p className="border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
            Click a vessel to filter the crew list to that assignment.
          </p>
        </div>
      ) : null}
    </div>
  );
}

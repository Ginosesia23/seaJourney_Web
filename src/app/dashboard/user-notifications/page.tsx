'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { format, formatDistanceToNowStrict } from 'date-fns';
import {
  Bell,
  CheckCircle2,
  Circle,
  Loader2,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  MessageSquare,
  Shield,
  Waves,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import type { UserNotification, UserProfile } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUser, useSupabase } from '@/supabase';
import { useDoc } from '@/supabase/database';

type KindFilter = 'all' | string;
type ReadFilter = 'all' | 'unread' | 'read';

type NotificationRow = UserNotification & {
  userEmail: string | null;
  userName: string | null;
};

const KIND_META: Record<
  string,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  ais_state_change: { label: 'AIS state change', icon: Radar },
  ais_state_change_reminder: { label: 'AIS reminder', icon: Waves },
  sea_time: { label: 'Sea time', icon: CheckCircle2 },
  testimonial: { label: 'Testimonial', icon: Sparkles },
  admin_message: { label: 'Admin message', icon: MessageSquare },
  system: { label: 'System', icon: Shield },
};

const PAGE_SIZE = 100;

function kindLabel(kind: string | null): string {
  if (!kind) return 'Unspecified';
  return KIND_META[kind]?.label ?? kind;
}

function displayName(row: NotificationRow): string {
  return row.userName || row.userEmail || row.user_id.slice(0, 8) + '…';
}

export default function UserNotificationsPage() {
  const { user } = useUser();
  const { supabase } = useSupabase();
  const router = useRouter();
  const { toast } = useToast();

  const { data: userProfileRaw, isLoading: isLoadingProfile } =
    useDoc<UserProfile>('users', user?.id);

  const userProfile = useMemo(() => {
    if (!userProfileRaw) return null;
    const role =
      (userProfileRaw as { role?: string }).role ||
      userProfileRaw.role ||
      'crew';
    return { ...userProfileRaw, role } as UserProfile;
  }, [userProfileRaw]);

  const isAdmin = userProfile?.role === 'admin';

  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoadingProfile && userProfile && !isAdmin) {
      router.push('/dashboard');
    }
  }, [isAdmin, isLoadingProfile, userProfile, router]);

  const loadNotifications = useCallback(
    async (opts?: { soft?: boolean; nextLimit?: number }) => {
      if (!isAdmin) return;
      const soft = opts?.soft === true;
      const fetchLimit = opts?.nextLimit ?? limit;
      if (soft) setIsRefreshing(true);
      else setIsLoading(true);

      try {
        const { data, error } = await supabase
          .from('app_user_notifications')
          .select(
            'id, user_id, title, body, kind, metadata, read_at, created_at',
          )
          .order('created_at', { ascending: false })
          .limit(fetchLimit + 1);

        if (error) throw error;

        const raw = data || [];
        setHasMore(raw.length > fetchLimit);
        const page = raw.slice(0, fetchLimit);

        const userIds = [
          ...new Set(page.map((r) => r.user_id).filter(Boolean)),
        ];
        let userMap: Record<
          string,
          { email: string | null; name: string | null }
        > = {};

        if (userIds.length > 0) {
          const { data: users } = await supabase
            .from('users')
            .select('id, email, first_name, last_name, username')
            .in('id', userIds);
          if (users) {
            userMap = Object.fromEntries(
              users.map((u) => [
                u.id,
                {
                  email: u.email ?? null,
                  name:
                    [u.first_name, u.last_name]
                      .filter(Boolean)
                      .join(' ')
                      .trim() ||
                    u.username ||
                    null,
                },
              ]),
            );
          }
        }

        setRows(
          page.map((r) => ({
            id: r.id,
            user_id: r.user_id,
            title: r.title,
            body: r.body,
            kind: r.kind,
            metadata: (r.metadata as Record<string, unknown> | null) ?? null,
            read_at: r.read_at,
            created_at: r.created_at,
            userEmail: userMap[r.user_id]?.email ?? null,
            userName: userMap[r.user_id]?.name ?? null,
          })),
        );
        setLimit(fetchLimit);
      } catch (err) {
        console.error('[user-notifications] load', err);
        toast({
          variant: 'destructive',
          title: 'Could not load notifications',
          description:
            err instanceof Error
              ? err.message
              : 'Check app_user_notifications RLS and table.',
        });
        setRows([]);
        setHasMore(false);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [isAdmin, supabase, toast, limit],
  );

  useEffect(() => {
    if (!isAdmin) {
      setIsLoading(false);
      return;
    }
    void loadNotifications();
    // Initial load / admin gate only — refresh uses soft reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  const kindOptions = useMemo(() => {
    const set = new Set<string>();
    for (const row of rows) {
      if (row.kind) set.add(row.kind);
    }
    for (const key of Object.keys(KIND_META)) set.add(key);
    return Array.from(set).sort();
  }, [rows]);

  const filtered = useMemo(() => {
    let list = rows;
    if (kindFilter !== 'all') {
      list = list.filter((r) => (r.kind || '') === kindFilter);
    }
    if (readFilter === 'unread') {
      list = list.filter((r) => !r.read_at);
    } else if (readFilter === 'read') {
      list = list.filter((r) => Boolean(r.read_at));
    }
    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      list = list.filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          r.body.toLowerCase().includes(q) ||
          (r.userEmail || '').toLowerCase().includes(q) ||
          (r.userName || '').toLowerCase().includes(q) ||
          r.user_id.toLowerCase().includes(q) ||
          (r.kind || '').toLowerCase().includes(q),
      );
    }
    return list;
  }, [rows, kindFilter, readFilter, searchTerm]);

  const selected = filtered.find((r) => r.id === selectedId) || null;

  const stats = useMemo(() => {
    const unread = rows.filter((r) => !r.read_at).length;
    const byKind = new Map<string, number>();
    for (const r of rows) {
      const k = r.kind || 'unspecified';
      byKind.set(k, (byKind.get(k) || 0) + 1);
    }
    return {
      total: rows.length,
      unread,
      read: rows.length - unread,
      topKinds: Array.from(byKind.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4),
    };
  }, [rows]);

  if (isLoadingProfile) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!isAdmin) return null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Bell className="h-3.5 w-3.5" />
            <span>Platform</span>
            <span className="text-border">/</span>
            <span className="text-foreground">User notifications</span>
          </div>
          <h1 className="text-xl font-medium tracking-tight text-foreground">
            User notifications
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Every push/inbox notification written to{' '}
            <span className="font-mono text-[11px]">app_user_notifications</span>
            — AIS, sea time, testimonials, admin messages, and system.
          </p>
        </div>
        <Button
          variant="outline"
          className="h-8 shrink-0 rounded-md border-border text-xs"
          disabled={isRefreshing || isLoading}
          onClick={() => void loadNotifications({ soft: true })}
        >
          {isRefreshing ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          )}
          Refresh
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Loaded', value: stats.total, hint: `Latest ${limit}` },
          { label: 'Unread', value: stats.unread, hint: 'read_at is null' },
          { label: 'Read', value: stats.read, hint: 'Opened on device / web' },
          {
            label: 'Showing',
            value: filtered.length,
            hint: 'After filters',
          },
        ].map((tile) => (
          <div
            key={tile.label}
            className="overflow-hidden rounded-md border border-border bg-background"
          >
            <div className="border-b border-border bg-muted/40 px-3 py-2">
              <span className="text-[11px] font-medium text-muted-foreground">
                {tile.label}
              </span>
            </div>
            <div className="px-3 py-3">
              {isLoading ? (
                <Skeleton className="h-7 w-12" />
              ) : (
                <>
                  <div className="font-mono text-2xl font-medium tabular-nums tracking-tight">
                    {tile.value}
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {tile.hint}
                  </p>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search user, title, body, kind…"
            className="h-8 rounded-md border-border bg-background pl-8 text-xs shadow-none"
          />
        </div>
        <Select value={kindFilter} onValueChange={setKindFilter}>
          <SelectTrigger className="h-8 w-full rounded-md border-border text-xs sm:w-[200px]">
            <SelectValue placeholder="Kind" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              All kinds
            </SelectItem>
            {kindOptions.map((k) => (
              <SelectItem key={k} value={k} className="text-xs">
                {kindLabel(k)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={readFilter}
          onValueChange={(v) => setReadFilter(v as ReadFilter)}
        >
          <SelectTrigger className="h-8 w-full rounded-md border-border text-xs sm:w-[160px]">
            <SelectValue placeholder="Read status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              Read + unread
            </SelectItem>
            <SelectItem value="unread" className="text-xs">
              Unread only
            </SelectItem>
            <SelectItem value="read" className="text-xs">
              Read only
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid h-[min(70vh,720px)] gap-3 lg:grid-cols-[1.2fr_0.8fr] lg:items-stretch">
        <div className="flex min-h-0 flex-col overflow-hidden rounded-md border border-border bg-muted/40">
          <div className="min-h-0 flex-1 overflow-auto">
            <Table>
              <TableHeader className="sticky top-0 z-10">
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="h-9 bg-muted text-[11px] font-normal text-muted-foreground">
                    When
                  </TableHead>
                  <TableHead className="h-9 bg-muted text-[11px] font-normal text-muted-foreground">
                    User
                  </TableHead>
                  <TableHead className="h-9 bg-muted text-[11px] font-normal text-muted-foreground">
                    Kind
                  </TableHead>
                  <TableHead className="h-9 bg-muted text-[11px] font-normal text-muted-foreground">
                    Title
                  </TableHead>
                  <TableHead className="h-9 w-16 bg-muted text-[11px] font-normal text-muted-foreground">
                    Status
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-32 bg-background text-center text-sm text-muted-foreground"
                    >
                      <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
                      Loading notifications…
                    </TableCell>
                  </TableRow>
                ) : filtered.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-32 bg-background text-center text-sm text-muted-foreground"
                    >
                      No notifications match these filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((row) => {
                    const Icon = row.kind
                      ? KIND_META[row.kind]?.icon || Bell
                      : Bell;
                    const active = row.id === selectedId;
                    return (
                      <TableRow
                        key={row.id}
                        className={cn(
                          'cursor-pointer border-border bg-background hover:bg-muted/40',
                          active && 'bg-muted/60',
                        )}
                        onClick={() => setSelectedId(row.id)}
                      >
                        <TableCell className="py-2.5 align-middle">
                          <div className="min-w-0">
                            <p className="text-xs text-foreground">
                              {formatDistanceToNowStrict(
                                new Date(row.created_at),
                                { addSuffix: true },
                              )}
                            </p>
                            <p className="font-mono text-[10px] text-muted-foreground">
                              {format(
                                new Date(row.created_at),
                                'd MMM · HH:mm',
                              )}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="py-2.5 align-middle">
                          <div className="min-w-0 max-w-[160px]">
                            <p className="truncate text-xs text-foreground">
                              {displayName(row)}
                            </p>
                            {row.userEmail ? (
                              <p className="truncate font-mono text-[10px] text-muted-foreground">
                                {row.userEmail}
                              </p>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="py-2.5 align-middle">
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <Icon className="h-3 w-3 shrink-0" />
                            {kindLabel(row.kind)}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 align-middle">
                          <p className="max-w-[220px] truncate text-xs text-foreground">
                            {row.title}
                          </p>
                        </TableCell>
                        <TableCell className="py-2.5 align-middle">
                          {row.read_at ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3 w-3" />
                              Read
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                              <Circle className="h-3 w-3" />
                              Unread
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
          {hasMore ? (
            <div className="shrink-0 border-t border-border bg-background px-3 py-2">
              <Button
                variant="outline"
                className="h-8 w-full rounded-md border-border text-xs"
                disabled={isLoading || isRefreshing}
                onClick={() =>
                  void loadNotifications({
                    soft: true,
                    nextLimit: limit + PAGE_SIZE,
                  })
                }
              >
                Load more
              </Button>
            </div>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-col overflow-hidden rounded-md border border-border bg-background lg:sticky lg:top-4 lg:self-start lg:h-[min(70vh,720px)]">
          <div className="shrink-0 border-b border-border bg-muted/40 px-4 py-2.5">
            <p className="text-xs font-medium text-foreground">Detail</p>
          </div>
          {selected ? (
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-medium text-foreground">
                    {selected.title}
                  </h2>
                  <Badge variant="outline" className="text-[10px]">
                    {kindLabel(selected.kind)}
                  </Badge>
                  {selected.read_at ? (
                    <Badge className="bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-400">
                      Read
                    </Badge>
                  ) : (
                    <Badge className="bg-amber-500/15 text-[10px] text-amber-800 dark:text-amber-300">
                      Unread
                    </Badge>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Sent{' '}
                  {format(
                    new Date(selected.created_at),
                    'd MMM yyyy · HH:mm:ss',
                  )}
                  {selected.read_at
                    ? ` · read ${format(
                        new Date(selected.read_at),
                        'd MMM yyyy · HH:mm',
                      )}`
                    : ''}
                </p>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] text-muted-foreground">Recipient</p>
                <Link
                  href={`/dashboard/users/${selected.user_id}`}
                  className="text-sm text-foreground underline-offset-2 hover:underline"
                >
                  {displayName(selected)}
                </Link>
                {selected.userEmail ? (
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {selected.userEmail}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1">
                <p className="text-[11px] text-muted-foreground">Body</p>
                <p className="whitespace-pre-wrap rounded-md border border-border bg-muted/30 px-3 py-2.5 text-sm text-foreground">
                  {selected.body}
                </p>
              </div>

              {selected.metadata &&
              Object.keys(selected.metadata).length > 0 ? (
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">Metadata</p>
                  <pre className="overflow-x-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-[11px] text-muted-foreground">
                    {JSON.stringify(selected.metadata, null, 2)}
                  </pre>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
              <Bell className="h-5 w-5 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                Select a notification to inspect title, body, and metadata.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

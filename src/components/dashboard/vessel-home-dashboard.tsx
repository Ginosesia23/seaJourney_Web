'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  Anchor,
  ArrowRight,
  Building,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  FileText,
  History,
  LifeBuoy,
  MapPin,
  Radio,
  Ship,
  Users,
  Waves,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import {
  addDays,
  endOfMonth,
  format,
  isWithinInterval,
  parse,
  startOfMonth,
} from 'date-fns';

import {
  DashboardHeader,
  DashboardPanel,
  DashboardQuickLinks,
  DashboardStatRow,
} from '@/components/dashboard/dashboard-home-ui';
import { useCalendarColorStyle } from '@/components/calendar-color-style-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useCentralVesselAis } from '@/lib/ais/use-central-vessel-ais';
import { withCalendarStateColors } from '@/lib/calendar-state-colors';
import { isOfficerPosition, maritimePositionsByRank } from '@/lib/maritime-positions';
import { calculateStandbyDays } from '@/lib/standby-calculation';
import type { DailyStatus, StateLog, Vessel } from '@/lib/types';
import { cn } from '@/lib/utils';
import {
  getVesselCalculationCategory,
  isAllDaysExceptLeaveCountAsSea,
  VESSEL_CALCULATION_CATEGORY_LABELS,
} from '@/lib/vessel-calculation-categories';
import { vesselTypes } from '@/lib/vessel-types';
import {
  assignmentsOnWatchNow,
  fmtWatchHour,
  parseWatchScheduleRow,
} from '@/lib/watch-schedule-now';
import type { WatchSchedule } from '@/lib/watch-schedule-types';
import { useSupabase } from '@/supabase';

const CALCULATOR_POSITIONS = maritimePositionsByRank();

const vesselStateDefs: { value: DailyStatus; label: string; icon: LucideIcon }[] =
  [
    { value: 'underway', label: 'Underway', icon: Waves },
    { value: 'at-anchor', label: 'At Anchor', icon: Anchor },
    { value: 'in-port', label: 'Moored', icon: Building },
    { value: 'on-leave', label: 'On Leave', icon: LifeBuoy },
    { value: 'in-yard', label: 'In Yard', icon: Wrench },
  ];

type CrewMember = {
  userId: string;
  name: string;
  position: string | null;
  onboard: boolean;
};

type AttentionItem = {
  id: string;
  title: string;
  detail: string;
  href: string;
  tone?: 'default' | 'amber' | 'sky';
  /** Secondary CTA (e.g. create testimonial). */
  actionHref?: string;
  actionLabel?: string;
};

type UpcomingItem = {
  id: string;
  title: string;
  detail: string;
  dateIso: string;
  href: string;
  actionHref?: string;
  actionLabel?: string;
  kind?: 'leave-start' | 'leave-end' | 'watch';
};

/** Days ahead to surface leave starts + testimonial prompts. */
const LEAVE_START_LOOKAHEAD_DAYS = 14;
/** Within this window, uncovered leave starts also land in Needs attention. */
const LEAVE_TESTIMONIAL_ATTENTION_DAYS = 7;

type VesselHomeDashboardProps = {
  vesselId: string;
  vessel?: Vessel | null;
  userId: string;
  accessToken: string | null;
};

function displayName(row: {
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
}): string {
  const full = `${row.first_name || ''} ${row.last_name || ''}`.trim();
  return full || row.username || 'Crew member';
}

export function VesselHomeDashboard({
  vesselId,
  vessel,
  userId,
  accessToken,
}: VesselHomeDashboardProps) {
  const { supabase } = useSupabase();
  const { style: calendarColorStyle, appearance: calendarAppearance, colorRevision } =
    useCalendarColorStyle();
  const vesselStates = useMemo(
    () =>
      withCalendarStateColors(
        vesselStateDefs,
        calendarColorStyle,
        calendarAppearance,
      ),
    [calendarAppearance, calendarColorStyle, colorRevision],
  );

  const [loading, setLoading] = useState(true);
  const [crew, setCrew] = useState<CrewMember[]>([]);
  const [attention, setAttention] = useState<AttentionItem[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingItem[]>([]);
  const [onWatchNow, setOnWatchNow] = useState<
    Array<{ userName: string; startHour: number; endHour: number }>
  >([]);
  const [todayStatus, setTodayStatus] = useState<string | null>(null);
  const [currentMonthSeaDays, setCurrentMonthSeaDays] = useState(0);
  const [currentMonthDays, setCurrentMonthDays] = useState(0);
  const [vesselStateLogs, setVesselStateLogs] = useState<StateLog[] | null>(null);
  const [seaTimeRangeStart, setSeaTimeRangeStart] = useState(() =>
    format(startOfMonth(new Date()), 'yyyy-MM-dd'),
  );
  const [seaTimeRangeEnd, setSeaTimeRangeEnd] = useState(() =>
    format(new Date(), 'yyyy-MM-dd'),
  );
  const [seaTimePosition, setSeaTimePosition] = useState('Deckhand');

  const { ais, loading: aisLoading } = useCentralVesselAis({
    vesselId,
    accessToken,
    enabled: !!vesselId && !!accessToken,
  });

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const todayIso = format(new Date(), 'yyyy-MM-dd');
        const weekEndIso = format(addDays(new Date(), 7), 'yyyy-MM-dd');

        const { data: vesselRow } = await supabase
          .from('vessels')
          .select('vessel_manager_id')
          .eq('id', vesselId)
          .maybeSingle();
        const vesselManagerId =
          (vesselRow?.vessel_manager_id as string | undefined) || userId;

        const { data: assignmentRows } = await supabase
          .from('vessel_assignments')
          .select('user_id, onboard, position')
          .eq('vessel_id', vesselId)
          .is('end_date', null);

        const assignmentUserIds = [
          ...new Set((assignmentRows ?? []).map((a) => a.user_id as string)),
        ];

        const { data: userRows } =
          assignmentUserIds.length > 0
            ? await supabase
                .from('users')
                .select('id, first_name, last_name, username, role, position')
                .in('id', assignmentUserIds)
            : { data: [] as Array<Record<string, unknown>> };

        const userMap = new Map(
          (userRows ?? []).map((u) => [u.id as string, u]),
        );
        const vesselAccountIds = new Set<string>([vesselManagerId]);
        for (const u of userRows ?? []) {
          if (String(u.role || '').toLowerCase() === 'vessel') {
            vesselAccountIds.add(u.id as string);
          }
        }

        const crewList: CrewMember[] = (assignmentRows ?? [])
          .filter((a) => !vesselAccountIds.has(a.user_id as string))
          .map((a) => {
            const profile = userMap.get(a.user_id as string);
            return {
              userId: a.user_id as string,
              name: profile
                ? displayName(profile as Parameters<typeof displayName>[0])
                : 'Crew member',
              position:
                (a.position as string | null) ||
                (profile?.position as string | null) ||
                null,
              onboard: a.onboard === true,
            };
          })
          .sort((a, b) => {
            if (a.onboard !== b.onboard) return a.onboard ? -1 : 1;
            return a.name.localeCompare(b.name);
          });

        if (!cancelled) setCrew(crewList);

        const { data: allLogs } = await supabase
          .from('daily_state_logs')
          .select('*')
          .eq('vessel_id', vesselId)
          .eq('user_id', vesselManagerId);

        const stateLogs: StateLog[] = (allLogs ?? []).map((log: Record<string, unknown>) => ({
          id: log.id as string,
          userId: log.user_id as string,
          vesselId: log.vessel_id as string,
          date: log.date as string,
          state: log.state as DailyStatus,
          isPartOfActivePassage: (log.is_part_of_active_passage as boolean) ?? false,
        }));

        if (!cancelled) {
          setVesselStateLogs(stateLogs);
          const todayLog = stateLogs.find((log) => log.date === todayIso);
          setTodayStatus(todayLog?.state ?? null);

          const now = new Date();
          const monthStart = startOfMonth(now);
          const monthEnd = endOfMonth(now);
          const currentMonthLogs = stateLogs.filter((log) => {
            const logDate = parse(log.date, 'yyyy-MM-dd', new Date());
            return isWithinInterval(logDate, { start: monthStart, end: monthEnd });
          });
          const { totalSeaDays: monthSeaDays } = calculateStandbyDays(
            currentMonthLogs,
            undefined,
            undefined,
            { atAnchorAsSeaService: true },
          );
          setCurrentMonthSeaDays(monthSeaDays);
          setCurrentMonthDays(currentMonthLogs.length);
        }

        // Attention queue
        const attentionItems: AttentionItem[] = [];

        const [
          testimonialsRes,
          seaTimeRes,
          captaincyRes,
          coverageRes,
          accessSentRes,
        ] = await Promise.all([
          supabase
            .from('testimonials')
            .select('id, user_id, created_at')
            .eq('vessel_id', vesselId)
            .eq('status', 'pending_captain')
            .order('created_at', { ascending: false })
            .limit(8),
          supabase
            .from('sea_time_requests')
            .select('id, created_at')
            .eq('vessel_id', vesselId)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(8),
          supabase
            .from('vessel_claim_requests')
            .select('id, created_at')
            .eq('vessel_id', vesselId)
            .in('status', ['pending', 'admin_approved'])
            .order('created_at', { ascending: false })
            .limit(8),
          supabase
            .from('vessel_plan_coverage_requests')
            .select('id, created_at, crew_user_id')
            .eq('vessel_id', vesselId)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(8),
          supabase
            .from('vessel_sea_time_access_requests')
            .select('id, created_at, crew_user_id')
            .eq('vessel_user_id', userId)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(8),
        ]);

        const testimonialUserIds = [
          ...new Set(
            (testimonialsRes.data ?? [])
              .map((row) => row.user_id as string | null)
              .filter((id): id is string => !!id),
          ),
        ];
        const testimonialNames = new Map<string, string>();
        if (testimonialUserIds.length > 0) {
          const { data: testimonialUsers } = await supabase
            .from('users')
            .select('id, first_name, last_name, username')
            .in('id', testimonialUserIds);
          for (const u of testimonialUsers ?? []) {
            testimonialNames.set(
              u.id as string,
              displayName(u as Parameters<typeof displayName>[0]),
            );
          }
        }
        for (const row of testimonialsRes.data ?? []) {
          const uid = row.user_id as string | null;
          attentionItems.push({
            id: `testimonial-${row.id}`,
            title: 'Testimonial awaiting approval',
            detail: (uid && testimonialNames.get(uid)) || 'Crew member',
            href: '/dashboard/inbox',
            tone: 'amber',
          });
        }
        for (const row of seaTimeRes.data ?? []) {
          attentionItems.push({
            id: `sea-time-${row.id}`,
            title: 'Sea-time request',
            detail: 'Pending review',
            href: '/dashboard/inbox',
            tone: 'sky',
          });
        }
        for (const row of captaincyRes.data ?? []) {
          attentionItems.push({
            id: `claim-${row.id}`,
            title: 'Captaincy / claim request',
            detail: 'Needs vessel response',
            href: '/dashboard/inbox',
            tone: 'amber',
          });
        }
        const pendingCoverage = coverageRes.data ?? [];
        const coverageCrewIds = [
          ...new Set(
            pendingCoverage
              .map((row) => row.crew_user_id as string | null)
              .filter((id): id is string => !!id),
          ),
        ];
        const assignedCoverageCrew = new Set<string>();
        if (coverageCrewIds.length > 0) {
          const { data: coverageAssignments } = await supabase
            .from('vessel_assignments')
            .select('user_id')
            .eq('vessel_id', vesselId)
            .in('user_id', coverageCrewIds)
            .is('end_date', null);
          for (const row of coverageAssignments ?? []) {
            if (row.user_id) assignedCoverageCrew.add(row.user_id as string);
          }
        }
        for (const row of pendingCoverage) {
          if (!assignedCoverageCrew.has(String(row.crew_user_id || ''))) continue;
          attentionItems.push({
            id: `coverage-${row.id}`,
            title: 'Plan coverage request',
            detail: 'Crew asked to pause their personal plan',
            href: '/dashboard/inbox',
          });
        }
        for (const row of accessSentRes.data ?? []) {
          attentionItems.push({
            id: `access-${row.id}`,
            title: 'Sea-time access pending',
            detail: 'Waiting for crew to approve sharing',
            href: '/dashboard/inbox',
          });
        }

        if (accessToken) {
          try {
            const res = await fetch('/api/trb/signoff/queue?status=pending', {
              headers: { Authorization: `Bearer ${accessToken}` },
            });
            if (res.ok) {
              const json = await res.json().catch(() => ({}));
              const requests = Array.isArray(json.requests) ? json.requests : [];
              for (const req of requests.slice(0, 8)) {
                const id = String(req.id ?? req.requestId ?? Math.random());
                attentionItems.push({
                  id: `trb-${id}`,
                  title: 'Training sign-off',
                  detail:
                    (req.traineeName as string) ||
                    (req.programmeName as string) ||
                    'Pending TRB sign-off',
                  href: '/dashboard/training-signoffs',
                  tone: 'sky',
                });
              }
            }
          } catch {
            // ignore — attention list still useful without TRB
          }
        }

        // Leave planner: upcoming starts (testimonial prompts) + returns
        const upcomingItems: UpcomingItem[] = [];
        const leaveStartHorizon = format(
          addDays(new Date(), LEAVE_START_LOOKAHEAD_DAYS),
          'yyyy-MM-dd',
        );
        const attentionLeaveHorizon = format(
          addDays(new Date(), LEAVE_TESTIMONIAL_ATTENTION_DAYS),
          'yyyy-MM-dd',
        );

        const [{ data: leaveReturnRows }, { data: leaveStartRows }] =
          await Promise.all([
            supabase
              .from('crew_leave_periods')
              .select('id, crew_user_id, start_date, end_date, notes')
              .eq('vessel_id', vesselId)
              .gte('end_date', todayIso)
              .lte('end_date', weekEndIso)
              .order('end_date', { ascending: true })
              .limit(12),
            supabase
              .from('crew_leave_periods')
              .select('id, crew_user_id, start_date, end_date, notes')
              .eq('vessel_id', vesselId)
              .gte('start_date', todayIso)
              .lte('start_date', leaveStartHorizon)
              .order('start_date', { ascending: true })
              .limit(20),
          ]);

        const leaveUserIds = [
          ...new Set([
            ...(leaveReturnRows ?? []).map((r) => r.crew_user_id as string),
            ...(leaveStartRows ?? []).map((r) => r.crew_user_id as string),
          ]),
        ];
        const leaveNameMap = new Map<string, string>();
        for (const member of crewList) {
          leaveNameMap.set(member.userId, member.name);
        }
        if (leaveUserIds.length > 0) {
          const missing = leaveUserIds.filter((id) => !leaveNameMap.has(id));
          if (missing.length > 0) {
            const { data: leaveUsers } = await supabase
              .from('users')
              .select('id, first_name, last_name, username')
              .in('id', missing);
            for (const u of leaveUsers ?? []) {
              leaveNameMap.set(
                u.id as string,
                displayName(u as Parameters<typeof displayName>[0]),
              );
            }
          }
        }

        // Crew who already have a draft / pending / recent signed testimonial
        // covering the end of this tour — skip the create prompt.
        const coveredForTestimonial = new Set<string>();
        if (leaveUserIds.length > 0) {
          const coverageFromIso = format(
            addDays(new Date(), -45),
            'yyyy-MM-dd',
          );
          const [{ data: vgRows }, { data: pendingOrRecent }] =
            await Promise.all([
              supabase
                .from('vessel_generated_testimonials')
                .select('crew_user_id, end_date, created_at')
                .eq('vessel_id', vesselId)
                .in('crew_user_id', leaveUserIds)
                .gte('end_date', coverageFromIso),
              supabase
                .from('testimonials')
                .select('user_id, end_date, status, created_at')
                .eq('vessel_id', vesselId)
                .in('user_id', leaveUserIds)
                .in('status', ['pending_captain', 'approved', 'pending_official'])
                .gte('end_date', coverageFromIso),
            ]);

          for (const row of vgRows ?? []) {
            if (row.crew_user_id) {
              coveredForTestimonial.add(row.crew_user_id as string);
            }
          }
          for (const row of pendingOrRecent ?? []) {
            if (row.user_id) coveredForTestimonial.add(row.user_id as string);
          }
        }

        // One prompt per crew (earliest leave start wins).
        const seenLeaveStartCrew = new Set<string>();
        for (const row of leaveStartRows ?? []) {
          const crewId = row.crew_user_id as string;
          if (seenLeaveStartCrew.has(crewId)) continue;
          seenLeaveStartCrew.add(crewId);

          const start = row.start_date as string;
          const name = leaveNameMap.get(crewId) || 'Crew member';
          const startLabel =
            start === todayIso
              ? 'Leaves today'
              : `Leave starts ${format(parse(start, 'yyyy-MM-dd', new Date()), 'EEE d MMM')}`;
          const hasTestimonial = coveredForTestimonial.has(crewId);
          const docsHref = `/dashboard/documents?type=testimonial&crewId=${encodeURIComponent(crewId)}`;

          upcomingItems.push({
            id: `leave-start-${row.id}`,
            title: `${name} going on leave`,
            detail: hasTestimonial
              ? `${startLabel} · testimonial already on file`
              : `${startLabel} · create a testimonial before they leave`,
            dateIso: start,
            href: '/dashboard/leave',
            kind: 'leave-start',
            actionHref: hasTestimonial ? undefined : docsHref,
            actionLabel: hasTestimonial ? undefined : 'Create testimonial',
          });

          if (
            !hasTestimonial &&
            start <= attentionLeaveHorizon
          ) {
            attentionItems.push({
              id: `leave-testimonial-${row.id}`,
              title: 'Testimonial before leave',
              detail: `${name} · ${startLabel.toLowerCase()}`,
              href: docsHref,
              tone: 'amber',
              actionHref: '/dashboard/leave',
              actionLabel: 'Leave planner',
            });
          }
        }

        if (!cancelled) setAttention(attentionItems.slice(0, 14));

        for (const row of leaveReturnRows ?? []) {
          const end = row.end_date as string;
          const name =
            leaveNameMap.get(row.crew_user_id as string) || 'Crew member';
          upcomingItems.push({
            id: `leave-end-${row.id}`,
            title: `${name} returns`,
            detail:
              end === todayIso
                ? 'Leave ends today'
                : `Leave ends ${format(parse(end, 'yyyy-MM-dd', new Date()), 'EEE d MMM')}`,
            dateIso: end,
            href: '/dashboard/leave',
            kind: 'leave-end',
          });
        }

        // Watch schedule (best-effort; Premium+ vessels)
        const { data: scheduleRows } = await supabase
          .from('watch_schedules')
          .select('*')
          .eq('vessel_id', vesselId)
          .order('created_at', { ascending: false })
          .limit(5);

        if (scheduleRows && scheduleRows.length > 0) {
          const schedules: WatchSchedule[] = scheduleRows.map((row) =>
            parseWatchScheduleRow(row as Record<string, unknown>),
          );
          const nowWatch = assignmentsOnWatchNow(schedules);
          if (!cancelled) {
            setOnWatchNow(
              nowWatch.map((w) => ({
                userName: w.userName,
                startHour: w.startHour,
                endHour: w.endHour,
              })),
            );
          }

          const seenWatch = new Set<string>();
          for (const schedule of schedules) {
            for (const assignment of schedule.assignments) {
              if (assignment.date < todayIso || assignment.date > weekEndIso) {
                continue;
              }
              if (assignment.date === todayIso) continue;
              const key = `${assignment.userId}:${assignment.date}:${assignment.startHour}`;
              if (seenWatch.has(key)) continue;
              seenWatch.add(key);
              upcomingItems.push({
                id: `watch-${key}`,
                title: `${assignment.userName} on watch`,
                detail: `${format(parse(assignment.date, 'yyyy-MM-dd', new Date()), 'EEE d MMM')} · ${fmtWatchHour(assignment.startHour)}–${fmtWatchHour(assignment.endHour)}`,
                dateIso: assignment.date,
                href: '/dashboard/watch-schedule',
              });
            }
          }
        } else if (!cancelled) {
          setOnWatchNow([]);
        }

        upcomingItems.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
        if (!cancelled) setUpcoming(upcomingItems.slice(0, 10));
      } catch (err) {
        console.error('[vessel-home]', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [accessToken, supabase, userId, vesselId]);

  const onboardCrew = useMemo(
    () => crew.filter((c) => c.onboard),
    [crew],
  );
  const offboardCrew = useMemo(
    () => crew.filter((c) => !c.onboard),
    [crew],
  );

  const todayStateInfo = todayStatus
    ? vesselStates.find((s) => s.value === todayStatus)
    : null;
  const TodayStateIcon = todayStateInfo?.icon || Ship;

  const vesselTypeLabel =
    vesselTypes.find((t) => t.value === vessel?.type)?.label ||
    vessel?.type ||
    'Vessel';

  const vesselSeaTimeInRange = useMemo(() => {
    const category = getVesselCalculationCategory(vessel?.type ?? null);
    const empty = {
      totalDays: 0,
      atSeaDays: 0,
      standbyDays: 0,
      seaServiceDays: 0,
      underwayDays: 0,
      atAnchorDays: 0,
      inPortDays: 0,
      inYardDays: 0,
      onLeaveDays: 0,
      commercialRules: isAllDaysExceptLeaveCountAsSea(category),
      officerPosition: isOfficerPosition(seaTimePosition),
      vesselCategory: category,
    };
    if (!vesselStateLogs || vesselStateLogs.length === 0) return null;
    if (!seaTimeRangeStart || !seaTimeRangeEnd || seaTimeRangeEnd < seaTimeRangeStart) {
      return null;
    }
    const filtered = vesselStateLogs.filter(
      (log) => log.date >= seaTimeRangeStart && log.date <= seaTimeRangeEnd,
    );
    if (filtered.length === 0) return empty;
    const partOfActivePassageDates = new Set<string>();
    let underwayDays = 0;
    let atAnchorDays = 0;
    let inPortDays = 0;
    let inYardDays = 0;
    let onLeaveDays = 0;
    filtered.forEach((log) => {
      if (log.isPartOfActivePassage) partOfActivePassageDates.add(log.date);
      if (log.state === 'underway') underwayDays += 1;
      else if (log.state === 'at-anchor') atAnchorDays += 1;
      else if (log.state === 'in-port') inPortDays += 1;
      else if (log.state === 'in-yard') inYardDays += 1;
      else if (log.state === 'on-leave') onLeaveDays += 1;
    });
    const commercialRules = isAllDaysExceptLeaveCountAsSea(category);
    const officerPosition = isOfficerPosition(seaTimePosition);
    let totalSeaDays: number;
    let totalStandbyDays: number;
    if (commercialRules) {
      totalSeaDays = filtered.length - onLeaveDays;
      totalStandbyDays = 0;
    } else {
      const result = calculateStandbyDays(
        filtered,
        undefined,
        partOfActivePassageDates,
        { atAnchorAsSeaService: officerPosition },
      );
      totalSeaDays = result.totalSeaDays;
      totalStandbyDays = result.totalStandbyDays;
    }
    return {
      totalDays: filtered.length,
      atSeaDays: totalSeaDays,
      standbyDays: totalStandbyDays,
      seaServiceDays: totalSeaDays + totalStandbyDays,
      underwayDays,
      atAnchorDays,
      inPortDays,
      inYardDays,
      onLeaveDays,
      commercialRules,
      officerPosition,
      vesselCategory: category,
    };
  }, [
    vessel?.type,
    vesselStateLogs,
    seaTimeRangeStart,
    seaTimeRangeEnd,
    seaTimePosition,
  ]);

  const loggedStateRows = vesselStates
    .filter((state) => state.value !== 'on-leave')
    .map((state) => ({
      ...state,
      count: vesselSeaTimeInRange
        ? state.value === 'underway'
          ? vesselSeaTimeInRange.underwayDays
          : state.value === 'at-anchor'
            ? vesselSeaTimeInRange.atAnchorDays
            : state.value === 'in-port'
              ? vesselSeaTimeInRange.inPortDays
              : vesselSeaTimeInRange.inYardDays
        : 0,
    }));

  const aisStateInfo = ais?.state
    ? vesselStates.find((s) => s.value === ais.state)
    : null;

  if (loading) {
    return (
      <div className="flex flex-col gap-6">
        <div className="space-y-2 border-b border-border pb-5">
          <Skeleton className="h-3 w-36" />
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="overflow-hidden rounded-md border border-border bg-background"
            >
              <div className="border-b border-border bg-muted/40 px-3 py-2">
                <Skeleton className="h-3 w-20" />
              </div>
              <div className="px-3 py-3">
                <Skeleton className="h-7 w-16" />
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-56 w-full rounded-md" />
          <Skeleton className="h-56 w-full rounded-md" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <DashboardHeader
        title={vessel?.name || 'Vessel home'}
        breadcrumb="Home"
        icon={Ship}
        description="What’s happening on board — attention, crew, and the next few days."
        actions={
          <>
            {todayStateInfo ? (
              <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
                <TodayStateIcon
                  className="h-3.5 w-3.5"
                  style={{ color: todayStateInfo.color }}
                />
                <span>Today</span>
                <span className="font-mono tabular-nums text-foreground">
                  {todayStateInfo.label}
                </span>
              </div>
            ) : null}
            <Button asChild variant="outline" size="sm" className="h-8 rounded-md text-xs">
              <Link href="/dashboard/current">
                <Activity className="mr-1.5 h-3.5 w-3.5" />
                Current
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm" className="h-8 rounded-md text-xs">
              <Link href="/dashboard/ais-tracking">
                <Radio className="mr-1.5 h-3.5 w-3.5" />
                AIS
              </Link>
            </Button>
          </>
        }
      />

      <DashboardStatRow
        items={[
          {
            label: 'Onboard',
            value: onboardCrew.length,
            hint: `${crew.length} active crew`,
            tone: 'emerald',
          },
          {
            label: 'Off board',
            value: offboardCrew.length,
            hint: 'On leave / away',
            tone: offboardCrew.length > 0 ? 'amber' : 'default',
          },
          {
            label: 'Needs attention',
            value: attention.length,
            hint: attention.length === 0 ? 'All clear' : 'Open items',
            tone: attention.length > 0 ? 'amber' : 'default',
          },
          {
            label: 'This month',
            value: currentMonthSeaDays,
            hint: `${currentMonthDays} days logged`,
            tone: 'sky',
          },
        ]}
      />

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="flex flex-col gap-4 lg:col-span-3">
          <DashboardPanel
            title="Needs attention"
            description="Actionable items for this vessel"
            action={
              <Button asChild variant="ghost" size="sm" className="h-7">
                <Link href="/dashboard/inbox">Inbox</Link>
              </Button>
            }
          >
            {attention.length > 0 ? (
              <ul className="divide-y divide-border">
                {attention.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <Link href={item.href} className="group min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground group-hover:underline">
                        {item.title}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {item.detail}
                      </p>
                    </Link>
                    {item.actionHref && item.actionLabel ? (
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-7 shrink-0 text-[11px]"
                      >
                        <Link href={item.actionHref}>{item.actionLabel}</Link>
                      </Button>
                    ) : (
                      <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <p className="text-sm font-medium">You’re caught up</p>
                <p className="text-[11px] text-muted-foreground">
                  No pending requests, sign-offs, or leave testimonials right now.
                </p>
                <Button asChild variant="outline" size="sm" className="mt-1 h-8 text-xs">
                  <Link href="/dashboard/inbox">Open inbox</Link>
                </Button>
              </div>
            )}
          </DashboardPanel>

          <DashboardPanel
            title="Coming up"
            description="Leave starts, returns, and watches — next 2 weeks"
            action={
              <Button asChild variant="ghost" size="sm" className="h-7">
                <Link href="/dashboard/leave">Leave planner</Link>
              </Button>
            }
          >
            {onWatchNow.length > 0 ? (
              <div className="mb-3 rounded-md border border-border bg-muted/20 px-3 py-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  On watch now
                </p>
                <div className="mt-1.5 space-y-1">
                  {onWatchNow.map((w) => (
                    <p
                      key={`${w.userName}-${w.startHour}`}
                      className="text-sm text-foreground"
                    >
                      {w.userName}
                      <span className="ml-2 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {fmtWatchHour(w.startHour)}–{fmtWatchHour(w.endHour)}
                      </span>
                    </p>
                  ))}
                </div>
              </div>
            ) : null}

            {upcoming.length > 0 ? (
              <ul className="divide-y divide-border">
                {upcoming.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <Link href={item.href} className="group min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium group-hover:underline">
                            {item.title}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {item.detail}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {format(
                            parse(item.dateIso, 'yyyy-MM-dd', new Date()),
                            'd MMM',
                          )}
                        </span>
                      </div>
                    </Link>
                    {item.actionHref && item.actionLabel ? (
                      <Button
                        asChild
                        size="sm"
                        className="h-7 shrink-0 self-start text-[11px]"
                      >
                        <Link href={item.actionHref}>{item.actionLabel}</Link>
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Nothing scheduled in the next two weeks. Add leave in the leave
                planner to get testimonial reminders.
              </p>
            )}
          </DashboardPanel>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-2">
          <DashboardPanel
            title="Vessel right now"
            description={vesselTypeLabel}
            action={
              <Button asChild variant="ghost" size="sm" className="h-7">
                <Link href="/dashboard/ais-tracking">Track</Link>
              </Button>
            }
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] text-muted-foreground">Logged state</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm font-medium">
                    {todayStateInfo ? (
                      <>
                        <TodayStateIcon
                          className="h-3.5 w-3.5"
                          style={{ color: todayStateInfo.color }}
                        />
                        {todayStateInfo.label}
                      </>
                    ) : (
                      <span className="text-muted-foreground">Not logged today</span>
                    )}
                  </p>
                </div>
                {aisStateInfo ? (
                  <div className="text-right">
                    <p className="text-[11px] text-muted-foreground">AIS</p>
                    <p
                      className="mt-0.5 font-mono text-sm font-medium tabular-nums"
                      style={{ color: aisStateInfo.color }}
                    >
                      {aisStateInfo.label}
                    </p>
                  </div>
                ) : null}
              </div>

              {aisLoading && !ais ? (
                <Skeleton className="h-16 w-full rounded-md" />
              ) : ais ? (
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-md border border-border bg-muted/20 px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Speed</p>
                    <p className="font-mono text-sm font-medium tabular-nums">
                      {ais.speed != null ? `${ais.speed.toFixed(1)} kn` : '—'}
                    </p>
                  </div>
                  <div className="rounded-md border border-border bg-muted/20 px-3 py-2">
                    <p className="text-[11px] text-muted-foreground">Updated</p>
                    <p className="font-mono text-sm font-medium tabular-nums">
                      {ais.ageMinutes != null
                        ? ais.ageMinutes < 1
                          ? 'Just now'
                          : `${Math.round(ais.ageMinutes)}m ago`
                        : '—'}
                      {ais.stale ? (
                        <span className="ml-1 text-[10px] text-amber-600">stale</span>
                      ) : null}
                    </p>
                  </div>
                  {ais.latitude != null && ais.longitude != null ? (
                    <div className="col-span-2 rounded-md border border-border bg-muted/20 px-3 py-2">
                      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <MapPin className="h-3 w-3" />
                        Position
                      </p>
                      <p className="mt-0.5 font-mono text-xs tabular-nums text-foreground">
                        {ais.latitude.toFixed(4)}, {ais.longitude.toFixed(4)}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Live AIS isn’t available for this vessel yet.
                </p>
              )}
            </div>
          </DashboardPanel>

          <DashboardPanel
            title="Onboard now"
            description={`${onboardCrew.length} on board · ${offboardCrew.length} away`}
            action={
              <Button asChild variant="ghost" size="sm" className="h-7">
                <Link href="/dashboard/crew">Manage</Link>
              </Button>
            }
          >
            {onboardCrew.length > 0 ? (
              <ul className="divide-y divide-border">
                {onboardCrew.slice(0, 8).map((member) => (
                  <li
                    key={member.userId}
                    className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{member.name}</p>
                      {member.position ? (
                        <p className="truncate text-[11px] text-muted-foreground">
                          {member.position}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                      Onboard
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-4 text-center text-xs text-muted-foreground">
                Nobody marked onboard right now.
              </p>
            )}

            {offboardCrew.length > 0 ? (
              <div className="mt-3 border-t border-border pt-3">
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Away
                </p>
                <ul className="space-y-1.5">
                  {offboardCrew.slice(0, 5).map((member) => (
                    <li
                      key={member.userId}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate text-muted-foreground">
                        {member.name}
                      </span>
                      <span className="shrink-0 text-[10px] text-amber-700">
                        Off board
                      </span>
                    </li>
                  ))}
                  {offboardCrew.length > 5 ? (
                    <li className="text-[11px] text-muted-foreground">
                      +{offboardCrew.length - 5} more
                    </li>
                  ) : null}
                </ul>
              </div>
            ) : null}
          </DashboardPanel>
        </div>
      </div>

      <DashboardQuickLinks
        links={[
          { href: '/dashboard/crew', label: 'Crew', icon: Users },
          { href: '/dashboard/inbox', label: 'Inbox', icon: FileText },
          { href: '/dashboard/calendar', label: 'Calendar', icon: Calendar },
          { href: '/dashboard/current', label: 'Current', icon: Activity },
          { href: '/dashboard/leave', label: 'Leave planner', icon: CalendarDays },
          {
            href: '/dashboard/watch-schedule',
            label: 'Nav Watch',
            icon: ClipboardList,
          },
        ]}
      />

      <DashboardPanel
        title="Sea-time calculator"
        description="Quick range check from this vessel’s logs"
        action={
          <Button asChild variant="ghost" size="sm" className="h-7">
            <Link href="/dashboard/calendar">
              <History className="mr-1.5 h-3.5 w-3.5" />
              Calendar
            </Link>
          </Button>
        }
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sea-time-from" className="text-[11px] text-muted-foreground">
                From
              </Label>
              <Input
                id="sea-time-from"
                type="date"
                value={seaTimeRangeStart}
                onChange={(e) => setSeaTimeRangeStart(e.target.value)}
                className="h-9 w-[10.75rem] rounded-md"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sea-time-to" className="text-[11px] text-muted-foreground">
                To
              </Label>
              <Input
                id="sea-time-to"
                type="date"
                value={seaTimeRangeEnd}
                onChange={(e) => setSeaTimeRangeEnd(e.target.value)}
                className="h-9 w-[10.75rem] rounded-md"
              />
            </div>
            <div className="space-y-1.5">
              <Label
                htmlFor="sea-time-position"
                className="text-[11px] text-muted-foreground"
              >
                Position
              </Label>
              <Select value={seaTimePosition} onValueChange={setSeaTimePosition}>
                <SelectTrigger
                  id="sea-time-position"
                  className="h-9 w-[16.5rem] rounded-md"
                >
                  <SelectValue placeholder="Select position" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectLabel>Officers</SelectLabel>
                    {CALCULATOR_POSITIONS.officers.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  <SelectGroup>
                    <SelectLabel>Deckhand / ratings</SelectLabel>
                    {CALCULATOR_POSITIONS.ratings.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>

          {vesselSeaTimeInRange ? (
            <>
              <p className="text-[11px] text-muted-foreground">
                {`${vesselTypeLabel} · ${VESSEL_CALCULATION_CATEGORY_LABELS[vesselSeaTimeInRange.vesselCategory].label}`}
                {vesselSeaTimeInRange.commercialRules
                  ? ' — commercial rules: all days onboard except leave count as sea time.'
                  : vesselSeaTimeInRange.officerPosition
                    ? ' — officer: at-anchor days count as sea service.'
                    : ' — deckhand / rating: at-anchor days may count as standby.'}
              </p>
              <div className="flex flex-col gap-4 border-t border-border pt-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Sea service
                  </p>
                  <p className="mt-1 font-mono text-3xl font-medium tabular-nums tracking-tight">
                    {vesselSeaTimeInRange.seaServiceDays}
                    <span className="ml-1.5 font-sans text-sm font-normal text-muted-foreground">
                      days
                    </span>
                  </p>
                </div>
                <dl className="grid grid-cols-3 gap-x-6 gap-y-1">
                  {[
                    { label: 'Days logged', value: vesselSeaTimeInRange.totalDays },
                    { label: 'At sea', value: vesselSeaTimeInRange.atSeaDays },
                    {
                      label: 'Standby',
                      value: vesselSeaTimeInRange.standbyDays,
                      className: 'text-[#7629BB]',
                    },
                  ].map((row) => (
                    <div key={row.label} className="min-w-[4.5rem]">
                      <dt className="text-[11px] text-muted-foreground">{row.label}</dt>
                      <dd
                        className={cn(
                          'mt-0.5 font-mono text-lg font-medium tabular-nums tracking-tight',
                          row.className,
                        )}
                      >
                        {row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-4 border-t border-border pt-4 sm:grid-cols-4">
                {loggedStateRows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <div key={row.value} className="min-w-0 space-y-2">
                      <div
                        className="h-1 rounded-full"
                        style={{
                          backgroundColor: row.color,
                          opacity: row.count > 0 ? 1 : 0.22,
                        }}
                      />
                      <div className="flex items-center gap-1.5">
                        <Icon
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: row.color }}
                        />
                        <span className="truncate text-[11px] text-muted-foreground">
                          {row.label}
                        </span>
                        <span
                          className="ml-auto font-mono text-sm font-medium tabular-nums"
                          style={{ color: row.color }}
                        >
                          {row.count}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="border-t border-border pt-4 text-sm text-muted-foreground">
              Choose a date range to calculate sea time from vessel logs.
            </p>
          )}
        </div>
      </DashboardPanel>
    </div>
  );
}

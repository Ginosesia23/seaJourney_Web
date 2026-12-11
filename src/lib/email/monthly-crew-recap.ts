import { endOfMonth, format, parse, startOfMonth, subMonths } from 'date-fns';
import { Resend } from 'resend';

import { loadPublishedMilestonesForUser } from '@/lib/applications/load-milestone-progress';
import { EMAIL_PRIMARY_BLUE } from '@/lib/email-colors';
import { nextLogMilestoneThreshold } from '@/lib/log-milestones';
import { computeSeaTimeInDateRange } from '@/lib/sea-time-in-range';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { normalizeStateLogDate } from '@/supabase/database/queries';
import type { DailyStatus, StateLog } from '@/lib/types';

const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;
const FROM_EMAIL =
  process.env.BILLING_FROM_EMAIL || 'SeaJourney <team@seajourney.co.uk>';
const SITE_URL =
  process.env.SITE_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  'https://www.seajourney.co.uk';

export type MonthlyCrewRecapStats = {
  monthKey: string;
  monthLabel: string;
  rangeStart: string;
  rangeEnd: string;
  loggedDays: number;
  daysInMonth: number;
  atSeaDays: number;
  standbyDays: number;
  underwayDays: number;
  atAnchorDays: number;
  inPortDays: number;
  onLeaveDays: number;
  inYardDays: number;
  passageCount: number;
  distanceNm: number;
};

/** Career totals + next ticket / log mark shown after the month block. */
export type MonthlyRecapCareerExtras = {
  documentedAtSeaDays: number;
  documentedTotalDays: number;
  documentedStandbyDays: number;
  nextMilestoneLabel: string | null;
  nextMilestonePercent: number | null;
  nextMilestoneMet: number | null;
  nextMilestoneTotal: number | null;
  nextSeaTimeCurrent: number | null;
  nextSeaTimeTarget: number | null;
  nextSeaTimeLabel: string | null;
  nextLogSeaDaysMark: number | null;
  trackedAtSeaDays: number | null;
};

export type MonthlyRecapUserResult = {
  userId: string;
  email: string | null;
  status:
    | 'sent'
    | 'dry_run'
    | 'skipped_no_email'
    | 'skipped_opt_out'
    | 'skipped_no_activity'
    | 'skipped_duplicate'
    | 'skipped_testing'
    | 'failed';
  error?: string;
  stats?: MonthlyCrewRecapStats;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Previous calendar month in UTC, or an explicit `YYYY-MM`. */
export function resolveRecapMonth(monthParam?: string | null): {
  monthKey: string;
  rangeStart: string;
  rangeEnd: string;
  monthLabel: string;
} {
  let anchor: Date;
  if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
    anchor = parse(`${monthParam}-01`, 'yyyy-MM-dd', new Date());
  } else {
    anchor = startOfMonth(subMonths(new Date(), 1));
  }
  const start = startOfMonth(anchor);
  const end = endOfMonth(anchor);
  return {
    monthKey: format(start, 'yyyy-MM'),
    rangeStart: format(start, 'yyyy-MM-dd'),
    rangeEnd: format(end, 'yyyy-MM-dd'),
    monthLabel: format(start, 'MMMM yyyy'),
  };
}

async function loadUserMonthLogs(
  userId: string,
  rangeStart: string,
  rangeEnd: string,
): Promise<StateLog[]> {
  const selectCols =
    'id, user_id, vessel_id, state, date, is_part_of_active_passage, notes, created_at, updated_at';

  let { data, error } = await supabaseAdmin
    .from('daily_state_logs')
    .select(selectCols)
    .eq('user_id', userId)
    .gte('date', rangeStart)
    .lte('date', rangeEnd)
    .order('date', { ascending: true });

  if (error && (error.message?.includes('column "date"') || error.code === '42703')) {
    const retry = await supabaseAdmin
      .from('daily_state_logs')
      .select(
        'id, user_id, vessel_id, state, log_date, is_part_of_active_passage, notes, created_at, updated_at',
      )
      .eq('user_id', userId)
      .gte('log_date', rangeStart)
      .lte('log_date', rangeEnd)
      .order('log_date', { ascending: true });
    data = retry.data as typeof data;
    error = retry.error;
  }

  if (error) throw new Error(error.message || 'Failed to load state logs');

  const logs: StateLog[] = [];
  for (const row of data || []) {
    const date =
      normalizeStateLogDate((row as { date?: unknown; log_date?: unknown }).date) ??
      normalizeStateLogDate((row as { log_date?: unknown }).log_date);
    if (!date) continue;
    logs.push({
      id: row.id as string,
      userId: row.user_id as string,
      vesselId: (row.vessel_id as string) || '',
      state: row.state as DailyStatus,
      date,
      isPartOfActivePassage: Boolean(row.is_part_of_active_passage),
      notes: (row.notes as string | undefined) || undefined,
      createdAt: row.created_at as string | undefined,
      updatedAt: row.updated_at as string | undefined,
    });
  }
  return logs;
}

async function loadPassageStats(
  userId: string,
  rangeStart: string,
  rangeEnd: string,
): Promise<{ passageCount: number; distanceNm: number }> {
  // Passages overlapping the month.
  const { data, error } = await supabaseAdmin
    .from('passage_logs')
    .select('id, start_time, end_time, distance_nm, crew_id')
    .eq('crew_id', userId)
    .lt('start_time', `${rangeEnd}T23:59:59.999Z`)
    .or(`end_time.gte.${rangeStart}T00:00:00.000Z,end_time.is.null`);

  if (error) {
    console.warn('[monthly-recap] passage_logs query failed', error.message);
    return { passageCount: 0, distanceNm: 0 };
  }

  let passageCount = 0;
  let distanceNm = 0;
  for (const row of data || []) {
    const start = String(row.start_time || '').slice(0, 10);
    const end = row.end_time ? String(row.end_time).slice(0, 10) : rangeEnd;
    if (end < rangeStart || start > rangeEnd) continue;
    passageCount += 1;
    if (typeof row.distance_nm === 'number' && Number.isFinite(row.distance_nm)) {
      distanceNm += row.distance_nm;
    }
  }

  return { passageCount, distanceNm: Math.round(distanceNm) };
}

export async function buildMonthlyCrewRecapStats(args: {
  userId: string;
  monthKey?: string;
  position?: string | null;
  role?: string | null;
  vesselType?: string | null;
}): Promise<MonthlyCrewRecapStats> {
  const month = resolveRecapMonth(args.monthKey);
  const logs = await loadUserMonthLogs(
    args.userId,
    month.rangeStart,
    month.rangeEnd,
  );

  const loggedDates = new Set(logs.map((l) => l.date));
  const sea = computeSeaTimeInDateRange({
    filteredLogs: logs,
    rangeStart: month.rangeStart,
    rangeEnd: month.rangeEnd,
    useCrewLogs: true,
    vesselType: args.vesselType,
    watchDates: new Set(),
    position: args.position,
    role: args.role,
  });

  const passages = await loadPassageStats(
    args.userId,
    month.rangeStart,
    month.rangeEnd,
  );

  const start = parse(month.rangeStart, 'yyyy-MM-dd', new Date());
  const end = parse(month.rangeEnd, 'yyyy-MM-dd', new Date());
  const daysInMonth =
    Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;

  return {
    monthKey: month.monthKey,
    monthLabel: month.monthLabel,
    rangeStart: month.rangeStart,
    rangeEnd: month.rangeEnd,
    loggedDays: loggedDates.size,
    daysInMonth,
    atSeaDays: sea.atSeaDays,
    standbyDays: sea.standbyDays,
    underwayDays: sea.underwayDays,
    atAnchorDays: sea.atAnchorDays,
    inPortDays: sea.inPortDays,
    onLeaveDays: sea.onLeaveDays,
    inYardDays: sea.inYardDays,
    passageCount: passages.passageCount,
    distanceNm: passages.distanceNm,
  };
}

function metricRow(
  label: string,
  value: string | number,
  accent = EMAIL_PRIMARY_BLUE,
): string {
  return `<td style="width:33%;padding:10px 8px;vertical-align:top;">
  <div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px;padding:12px 10px;text-align:center;">
    <div style="font-size:22px;font-weight:700;color:${accent};line-height:1.2;">${escapeHtml(String(value))}</div>
    <div style="margin-top:4px;font-size:11px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:#6b7280;">${escapeHtml(label)}</div>
  </div>
</td>`;
}

function careerExtrasBlock(career: MonthlyRecapCareerExtras | null | undefined): string {
  if (!career) return '';

  const hasTotals =
    career.documentedAtSeaDays > 0 ||
    career.documentedTotalDays > 0 ||
    (career.trackedAtSeaDays != null && career.trackedAtSeaDays > 0);
  const hasMilestone = Boolean(career.nextMilestoneLabel);
  const hasLogMark =
    career.nextLogSeaDaysMark != null &&
    career.trackedAtSeaDays != null;

  if (!hasTotals && !hasMilestone && !hasLogMark) return '';

  const remainingSea =
    career.nextSeaTimeCurrent != null &&
    career.nextSeaTimeTarget != null &&
    career.nextSeaTimeTarget > career.nextSeaTimeCurrent
      ? career.nextSeaTimeTarget - career.nextSeaTimeCurrent
      : null;

  const progressLine =
    career.nextMilestoneMet != null &&
    career.nextMilestoneTotal != null &&
    career.nextMilestoneTotal > 0
      ? `${career.nextMilestoneMet} of ${career.nextMilestoneTotal} requirements` +
        (career.nextMilestonePercent != null
          ? ` (${career.nextMilestonePercent}%)`
          : '')
      : null;

  const seaToward =
    career.nextSeaTimeCurrent != null && career.nextSeaTimeTarget != null
      ? `${career.nextSeaTimeCurrent} / ${career.nextSeaTimeTarget}${
          career.nextSeaTimeLabel ? ` ${escapeHtml(career.nextSeaTimeLabel)}` : ''
        }${
          remainingSea != null
            ? ` · ${remainingSea} to go`
            : career.nextSeaTimeCurrent >= career.nextSeaTimeTarget
              ? ' · met'
              : ''
        }`
      : null;

  return `
              <div style="margin:8px 0 20px;padding:16px 14px;background:#f0f7fc;border:1px solid #dbeafe;border-radius:12px;">
                <p style="margin:0 0 10px;color:#6b7280;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">Your totals &amp; next milestone</p>
                ${
                  hasTotals
                    ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;">
                  <tr>
                    ${metricRow('Career at sea', career.documentedAtSeaDays)}
                    ${metricRow('Career total', career.documentedTotalDays || '—')}
                    ${metricRow(
                      'Tracked at sea',
                      career.trackedAtSeaDays != null ? career.trackedAtSeaDays : '—',
                      '#0f766e',
                    )}
                  </tr>
                </table>
                <p style="margin:0 0 14px;color:#6b7280;font-size:11px;line-height:1.5;">Career figures use documented sea service (testimonials &amp; career records). Tracked is from your SeaJourney logs.</p>`
                    : ''
                }
                ${
                  hasMilestone
                    ? `<p style="margin:0 0 4px;color:#1e1e1e;font-size:15px;font-weight:700;line-height:1.4;">Next up: ${escapeHtml(career.nextMilestoneLabel || '')}</p>
                ${
                  progressLine
                    ? `<p style="margin:0 0 6px;color:#374151;font-size:13px;line-height:1.55;">${escapeHtml(progressLine)}</p>`
                    : ''
                }
                ${
                  seaToward
                    ? `<p style="margin:0 0 10px;color:#374151;font-size:13px;line-height:1.55;">Sea time toward it: ${seaToward}</p>`
                    : '<p style="margin:0 0 10px;color:#6b7280;font-size:13px;line-height:1.55;">Open Career Progress for the full checklist.</p>'
                }`
                    : ''
                }
                ${
                  hasLogMark
                    ? `<p style="margin:0 0 12px;color:#374151;font-size:13px;line-height:1.55;">Next logbook mark: <strong>${career.nextLogSeaDaysMark}</strong> days at sea (you’re at ${career.trackedAtSeaDays}).</p>`
                    : ''
                }
                <table width="100%" cellpadding="0" cellspacing="0">
                  <tr>
                    <td align="center" style="padding:4px 0 0;">
                      <a href="${SITE_URL}/dashboard/career-progress" style="display:inline-block;padding:11px 22px;background:#fff;color:${EMAIL_PRIMARY_BLUE};text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;border:1px solid ${EMAIL_PRIMARY_BLUE};">View career progress</a>
                    </td>
                  </tr>
                </table>
              </div>`;
}

export function sampleMonthlyRecapCareerExtras(): MonthlyRecapCareerExtras {
  return {
    documentedAtSeaDays: 412,
    documentedTotalDays: 480,
    documentedStandbyDays: 68,
    nextMilestoneLabel: 'Officer of the Watch',
    nextMilestonePercent: 62,
    nextMilestoneMet: 5,
    nextMilestoneTotal: 8,
    nextSeaTimeCurrent: 412,
    nextSeaTimeTarget: 500,
    nextSeaTimeLabel: 'at-sea days',
    nextLogSeaDaysMark: 500,
    trackedAtSeaDays: 387,
  };
}

export async function loadMonthlyRecapCareerExtras(
  userId: string,
): Promise<MonthlyRecapCareerExtras | null> {
  try {
    const published = await loadPublishedMilestonesForUser(userId);
    const documented = published.documentedSea || {
      atSeaDays: 0,
      totalDays: 0,
      standbyDays: 0,
    };

    let nextSeaTimeCurrent: number | null = null;
    let nextSeaTimeTarget: number | null = null;
    let nextSeaTimeLabel: string | null = null;
    const evaluations = published.nextProgress?.evaluations || [];
    const seaEval = evaluations.find(
      (e) =>
        e.requirementType === 'sea_time_min' &&
        typeof e.current === 'number' &&
        typeof e.target === 'number',
    );
    if (seaEval) {
      nextSeaTimeCurrent = seaEval.current ?? null;
      nextSeaTimeTarget = seaEval.target ?? null;
      const metric = seaEval.config?.metric || 'atSeaDays';
      nextSeaTimeLabel =
        metric === 'totalDays'
          ? 'total service days'
          : metric === 'standbyDays'
            ? 'standby days'
            : 'at-sea days';
    } else if (
      published.nextMilestone?.sea_time_min != null &&
      published.nextMilestone.sea_time_min > 0
    ) {
      const metric = published.nextMilestone.sea_time_metric || 'atSeaDays';
      nextSeaTimeTarget = published.nextMilestone.sea_time_min;
      nextSeaTimeCurrent =
        metric === 'totalDays'
          ? documented.totalDays
          : metric === 'standbyDays'
            ? documented.standbyDays
            : documented.atSeaDays;
      nextSeaTimeLabel =
        metric === 'totalDays'
          ? 'total service days'
          : metric === 'standbyDays'
            ? 'standby days'
            : 'at-sea days';
    }

    // Light tracked total: unique underway days from logs (for logbook mark + tracked card).
    let trackedAtSeaDays: number | null = null;
    try {
      const underwayDates = new Set<string>();
      let from = 0;
      const page = 1000;
      for (;;) {
        const { data, error } = await supabaseAdmin
          .from('daily_state_logs')
          .select('date, state')
          .eq('user_id', userId)
          .eq('state', 'underway')
          .range(from, from + page - 1);
        if (error) {
          // Older schemas may use log_date
          if (error.code === '42703' || error.message?.includes('column "date"')) {
            const retry = await supabaseAdmin
              .from('daily_state_logs')
              .select('log_date, state')
              .eq('user_id', userId)
              .eq('state', 'underway')
              .range(from, from + page - 1);
            if (retry.error) throw retry.error;
            for (const row of retry.data || []) {
              const d = normalizeStateLogDate(
                (row as { log_date?: unknown }).log_date,
              );
              if (d) underwayDates.add(d);
            }
            if (!retry.data || retry.data.length < page) break;
            from += page;
            continue;
          }
          throw error;
        }
        for (const row of data || []) {
          const d = normalizeStateLogDate((row as { date?: unknown }).date);
          if (d) underwayDates.add(d);
        }
        if (!data || data.length < page) break;
        from += page;
      }
      trackedAtSeaDays = underwayDates.size;
    } catch (err) {
      console.warn(
        '[monthly-recap] tracked lifetime sea failed',
        err instanceof Error ? err.message : err,
      );
    }

    const nextLogSeaDaysMark =
      trackedAtSeaDays != null
        ? nextLogMilestoneThreshold('sea_days', trackedAtSeaDays)
        : null;

    return {
      documentedAtSeaDays: documented.atSeaDays,
      documentedTotalDays: documented.totalDays,
      documentedStandbyDays: documented.standbyDays,
      nextMilestoneLabel: published.nextMilestone?.label ?? null,
      nextMilestonePercent: published.nextProgress?.progress?.percent ?? null,
      nextMilestoneMet: published.nextProgress?.progress?.metRequired ?? null,
      nextMilestoneTotal: published.nextProgress?.progress?.totalRequired ?? null,
      nextSeaTimeCurrent,
      nextSeaTimeTarget,
      nextSeaTimeLabel,
      nextLogSeaDaysMark,
      trackedAtSeaDays,
    };
  } catch (err) {
    console.warn(
      '[monthly-recap] career extras failed',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

export function buildMonthlyRecapEmailHtml(args: {
  firstName?: string | null;
  stats: MonthlyCrewRecapStats;
  career?: MonthlyRecapCareerExtras | null;
}): { subject: string; html: string } {
  const greeting = args.firstName
    ? `Hi ${escapeHtml(args.firstName)},`
    : 'Hi there,';
  const subject = `Your ${args.stats.monthLabel} SeaJourney recap`;
  const s = args.stats;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(subject)}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7fb;padding:28px 12px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 8px 28px rgba(23,43,66,0.12);">
          <tr>
            <td style="background:linear-gradient(165deg,#0f1c2c 0%,${EMAIL_PRIMARY_BLUE} 55%,#1f3a57 100%);padding:0;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr><td style="height:4px;background:#3EA7F5;font-size:0;line-height:0;">&nbsp;</td></tr>
                <tr>
                  <td style="padding:32px 28px;text-align:center;">
                    <img src="${SITE_URL}/logo-seajourney.png" alt="SeaJourney" width="180" style="display:block;margin:0 auto;max-width:180px;height:auto;border:0;" />
                    <p style="margin:16px 0 0;color:#fff;font-size:22px;font-weight:700;letter-spacing:-0.02em;">Your ${escapeHtml(s.monthLabel)} recap</p>
                    <p style="margin:8px 0 0;color:rgba(255,255,255,0.85);font-size:13px;">What you logged on SeaJourney this month</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 28px 8px;">
              <p style="margin:0 0 16px;color:#1e1e1e;font-size:16px;line-height:1.6;">${greeting}</p>
              <p style="margin:0 0 20px;color:#1e1e1e;font-size:16px;line-height:1.6;">
                Here’s a look at your sea service for <strong>${escapeHtml(s.monthLabel)}</strong>.
                You logged <strong>${s.loggedDays}</strong> of ${s.daysInMonth} days.
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;">
                <tr>
                  ${metricRow('At sea', s.atSeaDays)}
                  ${metricRow('Standby', s.standbyDays)}
                  ${metricRow('Passages', s.passageCount)}
                </tr>
              </table>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
                <tr>
                  ${metricRow('Distance', s.distanceNm > 0 ? `${s.distanceNm} nm` : '—', '#0f766e')}
                  ${metricRow('Underway', s.underwayDays)}
                  ${metricRow('On leave', s.onLeaveDays, '#667071')}
                </tr>
              </table>
              <p style="margin:0 0 8px;color:#6b7280;font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;">Day breakdown</p>
              <p style="margin:0 0 20px;color:#374151;font-size:14px;line-height:1.7;">
                Underway ${s.underwayDays} · At anchor ${s.atAnchorDays} · Moored ${s.inPortDays} ·
                In yard ${s.inYardDays} · On leave ${s.onLeaveDays}
              </p>
              ${careerExtrasBlock(args.career)}
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="padding:8px 0 12px;">
                    <a href="${SITE_URL}/dashboard/calendar" style="display:inline-block;padding:13px 28px;background:${EMAIL_PRIMARY_BLUE};color:#fff;text-decoration:none;border-radius:8px;font-size:15px;font-weight:600;">Open your calendar</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background:#f8fafc;border-top:1px solid #e5e7eb;">
              <p style="margin:0;color:#6b7280;font-size:12px;line-height:1.55;">
                You’re receiving this monthly recap because it’s enabled in your SeaJourney settings.
                You can turn it off anytime in
                <a href="${SITE_URL}/dashboard/settings" style="color:${EMAIL_PRIMARY_BLUE};">Settings</a>.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html };
}

async function alreadySent(userId: string, monthKey: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('monthly_recap_email_sends')
    .select('id')
    .eq('user_id', userId)
    .eq('month_key', monthKey)
    .eq('dry_run', false)
    .maybeSingle();
  if (error) {
    // Table may not exist yet — don't block forever; treat as not sent.
    if (error.code === '42P01' || error.message?.includes('monthly_recap_email_sends')) {
      return false;
    }
    console.warn('[monthly-recap] duplicate check failed', error.message);
    return false;
  }
  return Boolean(data);
}

async function recordSend(args: {
  userId: string;
  monthKey: string;
  subject: string;
  dryRun: boolean;
  stats: MonthlyCrewRecapStats;
}) {
  const { error } = await supabaseAdmin.from('monthly_recap_email_sends').upsert(
    {
      user_id: args.userId,
      month_key: args.monthKey,
      subject: args.subject,
      dry_run: args.dryRun,
      stats_json: args.stats,
      sent_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,month_key' },
  );
  if (error) {
    console.warn('[monthly-recap] audit upsert failed', error.message);
  }
}

/** Sample stats so admins can preview the template without picking a user. */
export function sampleMonthlyCrewRecapStats(
  monthKey?: string | null,
): MonthlyCrewRecapStats {
  const month = resolveRecapMonth(monthKey);
  const start = parse(month.rangeStart, 'yyyy-MM-dd', new Date());
  const end = parse(month.rangeEnd, 'yyyy-MM-dd', new Date());
  const daysInMonth =
    Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  return {
    monthKey: month.monthKey,
    monthLabel: month.monthLabel,
    rangeStart: month.rangeStart,
    rangeEnd: month.rangeEnd,
    loggedDays: Math.min(26, daysInMonth),
    daysInMonth,
    atSeaDays: 18,
    standbyDays: 4,
    underwayDays: 12,
    atAnchorDays: 3,
    inPortDays: 3,
    onLeaveDays: 4,
    inYardDays: 0,
    passageCount: 3,
    distanceNm: 842,
  };
}

async function statsForUser(
  userId: string,
  monthKey: string,
): Promise<{
  stats: MonthlyCrewRecapStats;
  firstName: string | null;
  email: string | null;
  role: string | null;
  label: string;
} | null> {
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, email, first_name, last_name, role')
    .eq('id', userId)
    .maybeSingle();
  if (!user) return null;

  const firstName =
    typeof user.first_name === 'string' ? user.first_name : null;
  const lastName = typeof user.last_name === 'string' ? user.last_name : null;
  const label =
    [firstName, lastName].filter(Boolean).join(' ').trim() ||
    (typeof user.email === 'string' ? user.email : null) ||
    'User';

  const { data: assignment } = await supabaseAdmin
    .from('vessel_assignments')
    .select('position, vessel_id')
    .eq('user_id', userId)
    .is('end_date', null)
    .order('start_date', { ascending: false })
    .limit(1)
    .maybeSingle();

  let vesselType: string | null = null;
  if (assignment?.vessel_id) {
    const { data: vessel } = await supabaseAdmin
      .from('vessels')
      .select('type')
      .eq('id', assignment.vessel_id)
      .maybeSingle();
    vesselType = (vessel?.type as string | undefined) || null;
  }

  const stats = await buildMonthlyCrewRecapStats({
    userId,
    monthKey,
    position: (assignment?.position as string | null) ?? null,
    role: (user.role as string | null) ?? null,
    vesselType,
  });

  return {
    stats,
    firstName,
    email: typeof user.email === 'string' ? user.email : null,
    role: typeof user.role === 'string' ? user.role : null,
    label,
  };
}

/** Resolve a vessel to the best crew/captain subject for a month preview. */
export async function resolveVesselRecapSubject(args: {
  vesselId: string;
  monthKey: string;
}): Promise<{
  userId: string;
  vesselName: string | null;
  reason: string;
} | null> {
  const { data: vessel } = await supabaseAdmin
    .from('vessels')
    .select('id, name, vessel_manager_id')
    .eq('id', args.vesselId)
    .maybeSingle();
  if (!vessel) return null;

  const vesselName =
    typeof vessel.name === 'string' && vessel.name.trim()
      ? vessel.name.trim()
      : null;

  const { data: assignments } = await supabaseAdmin
    .from('vessel_assignments')
    .select('user_id, position, end_date')
    .eq('vessel_id', args.vesselId)
    .is('end_date', null)
    .limit(80);

  const candidateIds = [
    ...new Set(
      (assignments || [])
        .map((a) => a.user_id as string)
        .filter(Boolean),
    ),
  ];

  if (candidateIds.length > 0) {
    const { data: users } = await supabaseAdmin
      .from('users')
      .select('id, role')
      .in('id', candidateIds)
      .in('role', ['crew', 'captain']);

    const pool = (users || []).slice(0, 20);
    const ranked = (
      await Promise.all(
        pool.map(async (u) => {
          const built = await statsForUser(u.id as string, args.monthKey);
          if (!built) return null;
          return {
            userId: u.id as string,
            loggedDays: built.stats.loggedDays + built.stats.passageCount,
          };
        }),
      )
    ).filter(Boolean) as Array<{ userId: string; loggedDays: number }>;

    ranked.sort((a, b) => b.loggedDays - a.loggedDays);
    if (ranked[0]) {
      return {
        userId: ranked[0].userId,
        vesselName,
        reason:
          ranked[0].loggedDays > 0
            ? 'active crew with most activity'
            : 'active crew on vessel',
      };
    }
  }

  const managerId =
    typeof vessel.vessel_manager_id === 'string'
      ? vessel.vessel_manager_id
      : null;
  if (managerId) {
    return {
      userId: managerId,
      vesselName,
      reason: 'vessel manager (no active crew found)',
    };
  }

  return null;
}

/**
 * Build subject + HTML for admin preview.
 * Pass userId and/or vesselId for real month stats; omit both for sample numbers.
 */
export async function buildMonthlyRecapPreview(opts?: {
  monthKey?: string | null;
  userId?: string | null;
  vesselId?: string | null;
  firstName?: string | null;
}): Promise<{
  subject: string;
  html: string;
  stats: MonthlyCrewRecapStats;
  firstName: string | null;
  source: 'user' | 'vessel' | 'sample';
  label: string | null;
  resolvedUserId: string | null;
  vesselName: string | null;
  resolveNote: string | null;
}> {
  const month = resolveRecapMonth(opts?.monthKey);
  let resolvedUserId: string | null = opts?.userId?.trim() || null;
  let source: 'user' | 'vessel' | 'sample' = 'sample';
  let vesselName: string | null = null;
  let resolveNote: string | null = null;
  let label: string | null = null;

  // Vessel-first: pick best crew on that vessel for the month.
  if (opts?.vesselId) {
    const resolved = await resolveVesselRecapSubject({
      vesselId: opts.vesselId,
      monthKey: month.monthKey,
    });
    if (resolved) {
      resolvedUserId = resolved.userId;
      vesselName = resolved.vesselName;
      resolveNote = resolved.reason;
      source = 'vessel';
    }
  } else if (resolvedUserId) {
    // If the selected account is a vessel manager, prefer crew on their vessel.
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('id, role')
      .eq('id', resolvedUserId)
      .maybeSingle();
    if (user?.role === 'vessel') {
      const { data: managed } = await supabaseAdmin
        .from('vessels')
        .select('id, name')
        .eq('vessel_manager_id', resolvedUserId)
        .limit(1)
        .maybeSingle();
      if (managed?.id) {
        const resolved = await resolveVesselRecapSubject({
          vesselId: managed.id as string,
          monthKey: month.monthKey,
        });
        if (resolved) {
          resolvedUserId = resolved.userId;
          vesselName =
            resolved.vesselName ||
            (typeof managed.name === 'string' ? managed.name : null);
          resolveNote = `vessel account → ${resolved.reason}`;
          source = 'vessel';
        }
      }
    } else {
      source = 'user';
    }
  }

  let stats: MonthlyCrewRecapStats;
  let firstName = opts?.firstName?.trim() || null;

  if (resolvedUserId) {
    const built = await statsForUser(resolvedUserId, month.monthKey);
    if (built) {
      stats = built.stats;
      firstName = firstName || built.firstName;
      label = built.label;
      if (source === 'sample') source = 'user';
    } else {
      stats = sampleMonthlyCrewRecapStats(month.monthKey);
      source = 'sample';
      resolvedUserId = null;
    }
  } else {
    stats = sampleMonthlyCrewRecapStats(month.monthKey);
  }

  const career = resolvedUserId
    ? await loadMonthlyRecapCareerExtras(resolvedUserId)
    : sampleMonthlyRecapCareerExtras();

  const { subject, html } = buildMonthlyRecapEmailHtml({
    firstName: firstName || 'Alex',
    stats,
    career,
  });

  return {
    subject,
    html,
    stats,
    firstName: firstName || 'Alex',
    source,
    label,
    resolvedUserId,
    vesselName,
    resolveNote,
  };
}

/**
 * Send (or dry-run) monthly recaps for crew + captains for a given month.
 */
export async function runMonthlyCrewRecaps(opts?: {
  dryRun?: boolean;
  monthKey?: string;
  /** Limit users processed (for tests). */
  limit?: number;
  /** Only these user ids (admin test). */
  userIds?: string[];
}): Promise<MonthlyRecapUserResult[]> {
  const dryRun = Boolean(opts?.dryRun);
  const month = resolveRecapMonth(opts?.monthKey);
  const results: MonthlyRecapUserResult[] = [];

  let usersQuery = supabaseAdmin
    .from('users')
    .select('id, email, first_name, last_name, role, is_testing')
    .in('role', ['crew', 'captain']);

  if (opts?.userIds?.length) {
    usersQuery = usersQuery.in('id', opts.userIds);
  }

  const { data: users, error: usersError } = await usersQuery.limit(
    opts?.limit && opts.limit > 0 ? opts.limit : 50_000,
  );

  if (usersError) {
    throw new Error(usersError.message || 'Failed to load users');
  }

  const userIds = (users || []).map((u) => u.id as string);
  const optedOut = new Set<string>();

  for (let i = 0; i < userIds.length; i += 500) {
    const chunk = userIds.slice(i, i + 500);
    const { data: prefs } = await supabaseAdmin
      .from('app_user_notification_preferences')
      .select('user_id, email_monthly_recap')
      .in('user_id', chunk)
      .eq('email_monthly_recap', false);
    for (const p of prefs || []) {
      optedOut.add(p.user_id as string);
    }
  }

  for (const user of users || []) {
    const userId = user.id as string;
    const email = typeof user.email === 'string' ? user.email.trim() : '';
    const role = (user.role as string) || null;

    if (user.is_testing === true) {
      results.push({ userId, email: email || null, status: 'skipped_testing' });
      continue;
    }
    if (!email || !email.includes('@')) {
      results.push({ userId, email: null, status: 'skipped_no_email' });
      continue;
    }
    if (optedOut.has(userId)) {
      results.push({ userId, email, status: 'skipped_opt_out' });
      continue;
    }
    if (!dryRun && (await alreadySent(userId, month.monthKey))) {
      results.push({ userId, email, status: 'skipped_duplicate' });
      continue;
    }

    try {
      const { data: assignment } = await supabaseAdmin
        .from('vessel_assignments')
        .select('position, vessel_id')
        .eq('user_id', userId)
        .is('end_date', null)
        .order('start_date', { ascending: false })
        .limit(1)
        .maybeSingle();

      let vesselType: string | null = null;
      if (assignment?.vessel_id) {
        const { data: vessel } = await supabaseAdmin
          .from('vessels')
          .select('type')
          .eq('id', assignment.vessel_id)
          .maybeSingle();
        vesselType = (vessel?.type as string | undefined) || null;
      }

      const stats = await buildMonthlyCrewRecapStats({
        userId,
        monthKey: month.monthKey,
        position: (assignment?.position as string | null) ?? null,
        role,
        vesselType,
      });

      if (stats.loggedDays === 0 && stats.passageCount === 0) {
        results.push({ userId, email, status: 'skipped_no_activity', stats });
        continue;
      }

      const career = await loadMonthlyRecapCareerExtras(userId);

      const { subject, html } = buildMonthlyRecapEmailHtml({
        firstName: (user.first_name as string | null) ?? null,
        stats,
        career,
      });

      if (dryRun) {
        results.push({ userId, email, status: 'dry_run', stats });
        continue;
      }

      if (!resend) {
        results.push({
          userId,
          email,
          status: 'failed',
          error: 'Resend not configured',
          stats,
        });
        continue;
      }

      const { error: sendError } = await resend.emails.send({
        from: FROM_EMAIL,
        to: email,
        subject,
        html,
      });

      if (sendError) {
        results.push({
          userId,
          email,
          status: 'failed',
          error:
            typeof sendError === 'object' && sendError && 'message' in sendError
              ? String((sendError as { message?: string }).message)
              : 'Send failed',
          stats,
        });
        continue;
      }

      await recordSend({
        userId,
        monthKey: month.monthKey,
        subject,
        dryRun: false,
        stats,
      });
      results.push({ userId, email, status: 'sent', stats });

      // Soft rate limit
      await new Promise((r) => setTimeout(r, 40));
    } catch (err) {
      results.push({
        userId,
        email,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }

  return results;
}

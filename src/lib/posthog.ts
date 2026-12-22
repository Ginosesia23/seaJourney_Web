import {
  PRODUCT_EVENTS,
  PRODUCT_FUNNELS,
  eventsForArea,
  normalizeScreenName,
  productEventSqlList,
  type ProductEventArea,
} from '@/lib/posthog-product-events';

type HogQLQueryResponse = {
  results?: unknown[][];
  columns?: string[];
  error?: string;
};

export type PostHogRange = '7d' | '30d' | '90d';

/** How testing/QA accounts (`users.is_testing`) appear in admin PostHog analytics. */
export type PostHogTestingFilter = 'hide' | 'all' | 'only';

export type PostHogTestingAccounts = {
  userIds: string[];
  emails: string[];
};

export type MatchedSeaJourneyUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  username: string;
};

export type PostHogRecentEvent = {
  timestamp: string;
  event: string;
  distinctId: string;
  email: string;
  path: string;
  screen: string;
  detail: string;
  platform: string;
  browser: string;
  device: string;
  os: string;
  matchedUser: MatchedSeaJourneyUser | null;
};

export type PostHogProductEvent = {
  event: string;
  area: ProductEventArea | 'other';
  count: number;
  users: number;
  countPrev: number;
  usersPrev: number;
};

export type PostHogProductBreakdown = {
  event: string;
  detail: string;
  count: number;
  users: number;
};

export type PostHogNamedScreen = {
  screen: string;
  views: number;
  users: number;
};

export type PostHogProductFunnel = {
  id: string;
  label: string;
  description: string;
  steps: Array<{
    event: string;
    users: number;
    count: number;
    fromFirst: number;
  }>;
};

export type PostHogExceptionEvent = {
  timestamp: string;
  distinctId: string;
  email: string;
  type: string;
  message: string;
  source: string;
  level: string;
  path: string;
  browser: string;
  os: string;
  stack: string;
  issueId: string;
  matchedUser: MatchedSeaJourneyUser | null;
};

export type PostHogExceptionGroup = {
  type: string;
  message: string;
  occurrences: number;
  users: number;
  lastSeen: string;
};

export type PostHogPerson = {
  /** Most recent distinct_id for this person (one person can have several). */
  distinctId: string;
  /** `seaJourney_user_id` person property set on identify. */
  seaJourneyUserId: string;
  email: string;
  personRole: string;
  /** Never identified — only personless anonymous events. */
  anonymous: boolean;
  events: number;
  pageviews: number;
  exceptions: number;
  firstSeen: string;
  lastSeen: string;
  matchedUser: MatchedSeaJourneyUser | null;
};

export type PostHogLocatedPerson = {
  distinctId: string;
  email: string;
  city: string;
  country: string;
  countryCode: string;
  lat: number;
  lng: number;
  events: number;
  lastSeen: string;
  matchedUser: MatchedSeaJourneyUser | null;
};

export type PostHogAnalytics = {
  range: PostHogRange;
  days: number;
  generatedAt: string;
  testingFilter: PostHogTestingFilter;
  /** SeaJourney accounts marked `is_testing` that were considered for this report. */
  testingAccountCount: number;
  totals: {
    uniqueUsers: number;
    uniqueUsersPrev: number;
    pageviews: number;
    pageviewsPrev: number;
    events: number;
    eventsPrev: number;
    sessions: number;
    sessionsPrev: number;
    exceptions: number;
    exceptionsPrev: number;
    avgEventsPerSession: number;
    avgPageviewsPerUser: number;
  };
  trend: Array<{
    day: string;
    uniqueUsers: number;
    pageviews: number;
    events: number;
    sessions: number;
    exceptions: number;
  }>;
  hourly: Array<{ hour: number; events: number; users: number }>;
  topPages: Array<{ path: string; views: number; users: number }>;
  dashboardPages: Array<{ path: string; views: number; users: number }>;
  topEvents: Array<{ event: string; count: number; users: number }>;
  customEvents: Array<{ event: string; count: number; users: number }>;
  productEvents: PostHogProductEvent[];
  productBreakdowns: PostHogProductBreakdown[];
  namedScreens: PostHogNamedScreen[];
  productFunnels: PostHogProductFunnel[];
  productTrend: Array<{
    day: string;
    auth: number;
    log: number;
    records: number;
    money: number;
    support: number;
  }>;
  platforms: Array<{ platform: string; users: number; events: number }>;
  productRecent: PostHogRecentEvent[];
  devices: Array<{ device: string; users: number; events: number }>;
  browsers: Array<{ browser: string; users: number; events: number }>;
  operatingSystems: Array<{ os: string; users: number; events: number }>;
  referrers: Array<{ referrer: string; users: number; events: number }>;
  roles: Array<{ role: string; users: number; events: number }>;
  recentEvents: PostHogRecentEvent[];
  people: PostHogPerson[];
  exceptions: PostHogExceptionEvent[];
  exceptionGroups: PostHogExceptionGroup[];
  countries: Array<{ country: string; countryCode: string; users: number; events: number }>;
  locations: Array<{
    lat: number;
    lng: number;
    city: string;
    country: string;
    countryCode: string;
    users: number;
    events: number;
  }>;
  locatedPeople: PostHogLocatedPerson[];
};

function posthogHost(): string {
  return (process.env.POSTHOG_HOST || 'https://us.posthog.com').replace(/\/$/, '');
}

function isConfigured(): boolean {
  return Boolean(process.env.POSTHOG_PERSONAL_API_KEY && process.env.POSTHOG_PROJECT_ID);
}

export function getPostHogConfigError(): string | null {
  const personalKey = (process.env.POSTHOG_PERSONAL_API_KEY || '').trim();
  if (!personalKey) {
    return 'POSTHOG_PERSONAL_API_KEY is not set. Create a personal API key in PostHog (Settings → Personal API keys) with query:read. It starts with phx_, not phc_.';
  }
  if (personalKey.startsWith('phc_')) {
    return 'POSTHOG_PERSONAL_API_KEY is a project API key (phc_). Put that in NEXT_PUBLIC_POSTHOG_KEY, and create a personal API key (phx_) for this field.';
  }
  if (!process.env.POSTHOG_PROJECT_ID) {
    return 'POSTHOG_PROJECT_ID is not set. Copy the project ID from PostHog project settings.';
  }
  return null;
}

function rangeDays(range: PostHogRange): number {
  if (range === '7d') return 7;
  if (range === '90d') return 90;
  return 30;
}

function toNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toStringValue(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  return String(value);
}

function rowsToObjects(payload: HogQLQueryResponse): Record<string, unknown>[] {
  const columns = payload.columns ?? [];
  const results = payload.results ?? [];
  return results.map((row) => {
    const obj: Record<string, unknown> = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}

async function runHogQL(sql: string, name: string): Promise<Record<string, unknown>[]> {
  const host = posthogHost();
  const projectId = process.env.POSTHOG_PROJECT_ID!;
  const key = (process.env.POSTHOG_PERSONAL_API_KEY || '').trim();

  const res = await fetch(`${host}/api/projects/${projectId}/query/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query: { kind: 'HogQLQuery', query: sql },
      name,
    }),
    cache: 'no-store',
  });

  const payload = (await res.json().catch(() => ({}))) as HogQLQueryResponse & {
    detail?: string | { detail?: string };
    type?: string;
  };

  if (!res.ok) {
    const detail =
      typeof payload.detail === 'string'
        ? payload.detail
        : payload.detail && typeof payload.detail === 'object'
          ? payload.detail.detail
          : payload.error;
    throw new Error(detail || `PostHog query failed (${res.status})`);
  }

  return rowsToObjects(payload);
}

async function runHogQLSafe(sql: string, name: string): Promise<Record<string, unknown>[]> {
  try {
    return await runHogQL(sql, name);
  } catch (err) {
    console.warn(`[posthog] ${name} failed:`, err);
    return [];
  }
}

/** Excludes local dev traffic (captured before the provider skipped localhost). */
const PROD_TRAFFIC = `AND NOT (
  startsWith(coalesce(toString(properties.$host), ''), 'localhost')
  OR startsWith(coalesce(toString(properties.$host), ''), '127.0.0.1')
  OR startsWith(coalesce(toString(properties.$host), ''), '0.0.0.0')
)`;

function hogqlQuote(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

function hogqlInList(values: string[]): string {
  return values.map(hogqlQuote).join(', ');
}

export function parsePostHogTestingFilter(value: string | null | undefined): PostHogTestingFilter {
  if (value === 'all' || value === 'only') return value;
  return 'hide';
}

/**
 * Traffic filter for admin PostHog queries.
 * Always drops localhost hosts. Optionally keeps only real customers by
 * excluding (or isolating) SeaJourney accounts marked `users.is_testing`.
 */
export function buildPostHogTrafficFilter(
  testingFilter: PostHogTestingFilter,
  testingAccounts: PostHogTestingAccounts,
): string {
  if (testingFilter === 'all') return PROD_TRAFFIC;

  const ids = [...new Set(testingAccounts.userIds.map((id) => id.trim()).filter(Boolean))];
  const emails = [
    ...new Set(
      testingAccounts.emails
        .map((email) => email.trim().toLowerCase())
        .filter((email) => email.includes('@')),
    ),
  ];

  const parts: string[] = ['toBool(person.properties.is_testing) = true'];
  if (ids.length > 0) {
    const list = hogqlInList(ids);
    parts.push(`toString(person.properties.seaJourney_user_id) IN (${list})`);
    parts.push(`toString(distinct_id) IN (${list})`);
  }
  if (emails.length > 0) {
    parts.push(`lower(toString(person.properties.email)) IN (${hogqlInList(emails)})`);
  }

  // No testing accounts on file — still drop anyone tagged is_testing on the person profile.
  if (ids.length === 0 && emails.length === 0 && testingFilter === 'hide') {
    return `${PROD_TRAFFIC} AND NOT (toBool(person.properties.is_testing) = true)`;
  }

  const testingMatch = `(${parts.join(' OR ')})`;
  if (testingFilter === 'only') {
    return `${PROD_TRAFFIC} AND ${testingMatch}`;
  }
  return `${PROD_TRAFFIC} AND NOT ${testingMatch}`;
}

function totalsSql(days: number, offsetDays: number, trafficFilter: string): string {
  const start = days + offsetDays;
  const end = offsetDays;
  const endClause =
    end === 0
      ? ''
      : ` AND timestamp < now() - interval ${end} day`;
  return `
    SELECT
      uniq(person_id) AS unique_users,
      countIf(event = '$pageview') AS pageviews,
      count() AS events,
      uniq(properties.$session_id) AS sessions,
      countIf(event = '$exception') AS exceptions
    FROM events
    WHERE timestamp >= now() - interval ${start} day ${trafficFilter}
      ${endClause}
  `;
}

export async function fetchPostHogAnalytics(
  range: PostHogRange,
  opts?: {
    testingFilter?: PostHogTestingFilter;
    testingAccounts?: PostHogTestingAccounts;
  },
): Promise<PostHogAnalytics> {
  if (!isConfigured()) {
    throw new Error(getPostHogConfigError() || 'PostHog is not configured');
  }

  const days = rangeDays(range);
  const testingFilter = opts?.testingFilter ?? 'hide';
  const testingAccounts = opts?.testingAccounts ?? { userIds: [], emails: [] };
  const testingAccountCount = new Set(
    testingAccounts.userIds.map((id) => id.trim()).filter(Boolean),
  ).size;
  const trafficFilter = buildPostHogTrafficFilter(testingFilter, testingAccounts);

  const [
    current,
    previous,
    trend,
    hourly,
    topPages,
    dashboardPages,
    topEvents,
    customEvents,
    devices,
    browsers,
    operatingSystems,
    referrers,
    roles,
    recentEvents,
    people,
    exceptions,
    exceptionGroups,
    countries,
    locations,
    locatedPeople,
    productEventRows,
    productBreakdownRows,
    namedScreenRows,
    productTrendRows,
    platformRows,
    productRecentRows,
  ] = await Promise.all([
    runHogQL(totalsSql(days, 0, trafficFilter), `seajourney-admin-totals-${days}`),
    runHogQL(totalsSql(days, days, trafficFilter), `seajourney-admin-totals-prev-${days}`),
    runHogQL(
      `
        SELECT
          toDate(timestamp) AS day,
          uniq(person_id) AS unique_users,
          countIf(event = '$pageview') AS pageviews,
          count() AS events,
          uniq(properties.$session_id) AS sessions,
          countIf(event = '$exception') AS exceptions
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY day
        ORDER BY day ASC
      `,
      `seajourney-admin-trend-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          toHour(timestamp) AS hour,
          count() AS events,
          uniq(person_id) AS users
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY hour
        ORDER BY hour ASC
      `,
      `seajourney-admin-hourly-${days}`,
    ),
    runHogQL(
      `
        SELECT
          coalesce(nullIf(properties.$pathname, ''), properties.$current_url, '(unknown)') AS path,
          count() AS views,
          uniq(person_id) AS users
        FROM events
        WHERE event = '$pageview'
          AND timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY path
        ORDER BY views DESC
        LIMIT 20
      `,
      `seajourney-admin-pages-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(nullIf(properties.$pathname, ''), '(unknown)') AS path,
          count() AS views,
          uniq(person_id) AS users
        FROM events
        WHERE event = '$pageview'
          AND timestamp >= now() - interval ${days} day ${trafficFilter}
          AND startsWith(coalesce(properties.$pathname, ''), '/dashboard')
        GROUP BY path
        ORDER BY views DESC
        LIMIT 20
      `,
      `seajourney-admin-dashboard-pages-${days}`,
    ),
    runHogQL(
      `
        SELECT
          event,
          count() AS count,
          uniq(person_id) AS users
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY event
        ORDER BY count DESC
        LIMIT 25
      `,
      `seajourney-admin-events-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          event,
          count() AS count,
          uniq(person_id) AS users
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND event NOT LIKE '$%'
        GROUP BY event
        ORDER BY count DESC
        LIMIT 40
      `,
      `seajourney-admin-custom-events-${days}`,
    ),
    runHogQL(
      `
        SELECT
          coalesce(nullIf(toString(properties.$device_type), ''), 'Unknown') AS device,
          uniq(person_id) AS users,
          count() AS events
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY device
        ORDER BY users DESC
      `,
      `seajourney-admin-devices-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(nullIf(toString(properties.$browser), ''), 'Unknown') AS browser,
          uniq(person_id) AS users,
          count() AS events
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY browser
        ORDER BY users DESC
        LIMIT 12
      `,
      `seajourney-admin-browsers-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(nullIf(toString(properties.$os), ''), 'Unknown') AS os,
          uniq(person_id) AS users,
          count() AS events
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY os
        ORDER BY users DESC
        LIMIT 12
      `,
      `seajourney-admin-os-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(
            nullIf(toString(properties.$referring_domain), ''),
            nullIf(toString(properties.$referrer), ''),
            '(direct)'
          ) AS referrer,
          uniq(person_id) AS users,
          count() AS events
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND event = '$pageview'
        GROUP BY referrer
        ORDER BY users DESC
        LIMIT 15
      `,
      `seajourney-admin-referrers-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(nullIf(lower(toString(person.properties.role)), ''), 'unknown') AS role,
          uniq(person_id) AS users,
          count() AS events
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY role
        ORDER BY users DESC
        LIMIT 12
      `,
      `seajourney-admin-roles-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          timestamp,
          event,
          distinct_id,
          toString(person.properties.email) AS email,
          coalesce(nullIf(toString(properties.$pathname), ''), toString(properties.$current_url), '') AS path,
          coalesce(nullIf(toString(properties.screen), ''), toString(properties.$screen_name), '') AS screen,
          coalesce(
            nullIf(toString(properties.reason), ''),
            nullIf(toString(properties.plan), ''),
            nullIf(toString(properties.state), ''),
            nullIf(toString(properties.filter), ''),
            nullIf(toString(properties.mode), ''),
            nullIf(toString(properties.kind), ''),
            nullIf(toString(properties.source), ''),
            ''
          ) AS detail,
          coalesce(nullIf(toString(properties.$lib), ''), '') AS platform,
          toString(properties.$browser) AS browser,
          toString(properties.$device_type) AS device,
          toString(properties.$os) AS os
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND event != '$pageleave'
        ORDER BY timestamp DESC
        LIMIT 100
      `,
      `seajourney-admin-recent-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          argMax(distinct_id, timestamp) AS distinct_id,
          any(toString(person.properties.seaJourney_user_id)) AS seajourney_user_id,
          any(toString(person.properties.email)) AS email,
          any(toString(person.properties.role)) AS person_role,
          countIf(toString(properties.$process_person_profile) = 'false') = count() AS anonymous,
          count() AS events,
          countIf(event = '$pageview') AS pageviews,
          countIf(event = '$exception') AS exceptions,
          min(timestamp) AS first_seen,
          max(timestamp) AS last_seen
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY person_id
        ORDER BY anonymous ASC, last_seen DESC
        LIMIT 80
      `,
      `seajourney-admin-people-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          timestamp,
          distinct_id,
          toString(person.properties.email) AS email,
          coalesce(nullIf(toString(properties.$exception_type), ''), '(unknown)') AS exception_type,
          coalesce(
            nullIf(toString(properties.$exception_message), ''),
            nullIf(toString(properties.$exception_values), ''),
            '(no message)'
          ) AS exception_message,
          toString(properties.$exception_source) AS source,
          toString(properties.$exception_level) AS level,
          coalesce(nullIf(toString(properties.$pathname), ''), toString(properties.$current_url), '') AS path,
          toString(properties.$browser) AS browser,
          toString(properties.$os) AS os,
          left(toString(properties.$exception_stack_trace_raw), 4000) AS stack,
          toString(properties.$exception_fingerprint) AS issue_id
        FROM events
        WHERE event = '$exception'
          AND timestamp >= now() - interval ${days} day ${trafficFilter}
        ORDER BY timestamp DESC
        LIMIT 60
      `,
      `seajourney-admin-exceptions-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(nullIf(toString(properties.$exception_type), ''), '(unknown)') AS exception_type,
          coalesce(
            nullIf(toString(properties.$exception_message), ''),
            '(no message)'
          ) AS exception_message,
          count() AS occurrences,
          uniq(person_id) AS users,
          max(timestamp) AS last_seen
        FROM events
        WHERE event = '$exception'
          AND timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY exception_type, exception_message
        ORDER BY occurrences DESC
        LIMIT 25
      `,
      `seajourney-admin-exception-groups-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(nullIf(toString(properties.$geoip_country_code), ''), 'XX') AS country_code,
          coalesce(nullIf(toString(properties.$geoip_country_name), ''), 'Unknown') AS country,
          uniq(person_id) AS users,
          count() AS events
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND isNotNull(properties.$geoip_country_code)
        GROUP BY country_code, country
        ORDER BY users DESC
        LIMIT 40
      `,
      `seajourney-admin-countries-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          round(toFloat(properties.$geoip_latitude), 2) AS lat,
          round(toFloat(properties.$geoip_longitude), 2) AS lng,
          any(toString(properties.$geoip_city_name)) AS city,
          any(toString(properties.$geoip_country_name)) AS country,
          any(toString(properties.$geoip_country_code)) AS country_code,
          uniq(person_id) AS users,
          count() AS events
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND isNotNull(properties.$geoip_latitude)
          AND isNotNull(properties.$geoip_longitude)
        GROUP BY lat, lng
        ORDER BY users DESC
        LIMIT 150
      `,
      `seajourney-admin-locations-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          distinct_id,
          any(toString(person.properties.email)) AS email,
          argMax(toString(properties.$geoip_city_name), timestamp) AS city,
          argMax(toString(properties.$geoip_country_name), timestamp) AS country,
          argMax(toString(properties.$geoip_country_code), timestamp) AS country_code,
          argMax(toFloat(properties.$geoip_latitude), timestamp) AS lat,
          argMax(toFloat(properties.$geoip_longitude), timestamp) AS lng,
          count() AS events,
          max(timestamp) AS last_seen
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND isNotNull(properties.$geoip_latitude)
          AND isNotNull(properties.$geoip_longitude)
        GROUP BY distinct_id
        ORDER BY last_seen DESC
        LIMIT 120
      `,
      `seajourney-admin-located-people-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          event,
          countIf(timestamp >= now() - interval ${days} day) AS count,
          uniqIf(person_id, timestamp >= now() - interval ${days} day) AS users,
          countIf(timestamp < now() - interval ${days} day) AS count_prev,
          uniqIf(person_id, timestamp < now() - interval ${days} day) AS users_prev
        FROM events
        WHERE timestamp >= now() - interval ${days * 2} day ${trafficFilter}
          AND event IN (${productEventSqlList()})
        GROUP BY event
      `,
      `seajourney-admin-product-events-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          event,
          multiIf(
            event = 'signup_failed', concat(coalesce(nullIf(toString(properties.account), ''), 'account'), ' · ', coalesce(nullIf(toString(properties.reason), ''), 'other')),
            event = 'login_failed', coalesce(nullIf(toString(properties.reason), ''), 'other'),
            event = 'auth_mode_changed', coalesce(nullIf(toString(properties.mode), ''), 'unknown'),
            event = 'state_changed', coalesce(nullIf(toString(properties.state), ''), 'unknown'),
            event = 'vessels_tab_switched', coalesce(nullIf(toString(properties.tab), ''), 'unknown'),
            event = 'subscription_upgrade_tapped', coalesce(nullIf(toString(properties.plan), ''), 'unknown'),
            event = 'records_filter_changed', concat(coalesce(nullIf(toString(properties.area), ''), 'records'), ' · ', coalesce(nullIf(toString(properties.filter), ''), 'all')),
            event = 'testimonial_coverage_filtered', coalesce(nullIf(toString(properties.filter), ''), 'all'),
            event = 'document_opened', coalesce(nullIf(toString(properties.kind), ''), 'document'),
            event = 'passage_started', coalesce(nullIf(toString(properties.source), ''), 'unknown'),
            event = 'watch_logged', coalesce(nullIf(toString(properties.method), ''), 'unknown'),
            event = 'support_ticket_submitted', coalesce(nullIf(toString(properties.type), ''), 'other'),
            '(none)'
          ) AS detail,
          count() AS count,
          uniq(person_id) AS users
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND event IN (${productEventSqlList()})
        GROUP BY event, detail
        ORDER BY count DESC
        LIMIT 80
      `,
      `seajourney-admin-product-breakdowns-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(
            nullIf(toString(properties.screen), ''),
            nullIf(toString(properties.$screen_name), ''),
            nullIf(toString(properties.$pathname), ''),
            '(unknown)'
          ) AS screen,
          count() AS views,
          uniq(person_id) AS users
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND event = 'page_opened'
        GROUP BY screen
        ORDER BY views DESC
        LIMIT 25
      `,
      `seajourney-admin-named-screens-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          toDate(timestamp) AS day,
          countIf(event IN (${eventsForArea('auth').map((e) => `'${e}'`).join(', ')})) AS auth,
          countIf(event IN (${eventsForArea('log').map((e) => `'${e}'`).join(', ')})) AS log,
          countIf(event IN (${eventsForArea('records').map((e) => `'${e}'`).join(', ')})) AS records,
          countIf(event IN (${eventsForArea('money').map((e) => `'${e}'`).join(', ')})) AS money,
          countIf(event IN (${eventsForArea('support').map((e) => `'${e}'`).join(', ')})) AS support
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND event IN (${productEventSqlList()})
        GROUP BY day
        ORDER BY day ASC
      `,
      `seajourney-admin-product-trend-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          coalesce(nullIf(toString(properties.$lib), ''), 'unknown') AS platform,
          uniq(person_id) AS users,
          count() AS events
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
        GROUP BY platform
        ORDER BY users DESC
        LIMIT 8
      `,
      `seajourney-admin-platforms-${days}`,
    ),
    runHogQLSafe(
      `
        SELECT
          timestamp,
          event,
          distinct_id,
          toString(person.properties.email) AS email,
          coalesce(nullIf(toString(properties.$pathname), ''), toString(properties.$current_url), '') AS path,
          coalesce(nullIf(toString(properties.screen), ''), toString(properties.$screen_name), '') AS screen,
          coalesce(
            nullIf(toString(properties.reason), ''),
            nullIf(toString(properties.plan), ''),
            nullIf(toString(properties.state), ''),
            nullIf(toString(properties.filter), ''),
            nullIf(toString(properties.mode), ''),
            nullIf(toString(properties.kind), ''),
            nullIf(toString(properties.source), ''),
            ''
          ) AS detail,
          coalesce(nullIf(toString(properties.$lib), ''), '') AS platform,
          toString(properties.$browser) AS browser,
          toString(properties.$device_type) AS device,
          toString(properties.$os) AS os
        FROM events
        WHERE timestamp >= now() - interval ${days} day ${trafficFilter}
          AND event IN (${productEventSqlList()})
        ORDER BY timestamp DESC
        LIMIT 80
      `,
      `seajourney-admin-product-recent-${days}`,
    ),
  ]);

  const cur = current[0] ?? {};
  const prev = previous[0] ?? {};
  const uniqueUsers = toNumber(cur.unique_users);
  const pageviews = toNumber(cur.pageviews);
  const events = toNumber(cur.events);
  const sessions = toNumber(cur.sessions);

  const hourlyByHour = new Map(
    hourly.map((row) => [toNumber(row.hour), row] as const),
  );
  const hourlyFilled = Array.from({ length: 24 }, (_, hour) => {
    const row = hourlyByHour.get(hour);
    return {
      hour,
      events: row ? toNumber(row.events) : 0,
      users: row ? toNumber(row.users) : 0,
    };
  });

  const mapRecent = (row: Record<string, unknown>) => ({
    timestamp: toStringValue(row.timestamp),
    event: toStringValue(row.event) || '(unknown)',
    distinctId: toStringValue(row.distinct_id),
    email: toStringValue(row.email),
    path: toStringValue(row.path),
    screen: normalizeScreenName(toStringValue(row.screen)),
    detail: toStringValue(row.detail),
    platform: toStringValue(row.platform),
    browser: toStringValue(row.browser),
    device: toStringValue(row.device),
    os: toStringValue(row.os),
    matchedUser: null,
  });

  const productByEvent = new Map(
    productEventRows.map((row) => [toStringValue(row.event), row] as const),
  );
  const productEvents = PRODUCT_EVENTS.map((def) => {
    const row = productByEvent.get(def.event);
    return {
      event: def.event,
      area: def.area,
      count: row ? toNumber(row.count) : 0,
      users: row ? toNumber(row.users) : 0,
      countPrev: row ? toNumber(row.count_prev) : 0,
      usersPrev: row ? toNumber(row.users_prev) : 0,
    };
  });
  const productFunnels = PRODUCT_FUNNELS.map((funnel) => {
    const steps = funnel.steps.map((event) => {
      const row = productEvents.find((item) => item.event === event);
      return {
        event,
        users: row?.users ?? 0,
        count: row?.count ?? 0,
        fromFirst: 0,
      };
    });
    const firstUsers = steps[0]?.users ?? 0;
    return {
      id: funnel.id,
      label: funnel.label,
      description: funnel.description,
      steps: steps.map((step) => ({
        ...step,
        fromFirst: firstUsers > 0 ? Math.round((step.users / firstUsers) * 100) : 0,
      })),
    };
  });

  return {
    range,
    days,
    generatedAt: new Date().toISOString(),
    testingFilter,
    testingAccountCount,
    totals: {
      uniqueUsers,
      uniqueUsersPrev: toNumber(prev.unique_users),
      pageviews,
      pageviewsPrev: toNumber(prev.pageviews),
      events,
      eventsPrev: toNumber(prev.events),
      sessions,
      sessionsPrev: toNumber(prev.sessions),
      exceptions: toNumber(cur.exceptions),
      exceptionsPrev: toNumber(prev.exceptions),
      avgEventsPerSession:
        sessions > 0 ? Math.round((events / sessions) * 10) / 10 : 0,
      avgPageviewsPerUser:
        uniqueUsers > 0 ? Math.round((pageviews / uniqueUsers) * 10) / 10 : 0,
    },
    trend: trend.map((row) => ({
      day: toStringValue(row.day).slice(0, 10),
      uniqueUsers: toNumber(row.unique_users),
      pageviews: toNumber(row.pageviews),
      events: toNumber(row.events),
      sessions: toNumber(row.sessions),
      exceptions: toNumber(row.exceptions),
    })),
    hourly: hourlyFilled,
    topPages: topPages.map((row) => ({
      path: toStringValue(row.path) || '(unknown)',
      views: toNumber(row.views),
      users: toNumber(row.users),
    })),
    dashboardPages: dashboardPages.map((row) => ({
      path: toStringValue(row.path) || '(unknown)',
      views: toNumber(row.views),
      users: toNumber(row.users),
    })),
    topEvents: topEvents.map((row) => ({
      event: toStringValue(row.event) || '(unknown)',
      count: toNumber(row.count),
      users: toNumber(row.users),
    })),
    customEvents: customEvents.map((row) => ({
      event: toStringValue(row.event) || '(unknown)',
      count: toNumber(row.count),
      users: toNumber(row.users),
    })),
    productEvents,
    productBreakdowns: productBreakdownRows.map((row) => ({
      event: toStringValue(row.event) || '(unknown)',
      detail: toStringValue(row.detail) || '(none)',
      count: toNumber(row.count),
      users: toNumber(row.users),
    })),
    namedScreens: Object.values(
      namedScreenRows.reduce<Record<string, { screen: string; views: number; users: number }>>(
        (acc, row) => {
          const screen = normalizeScreenName(toStringValue(row.screen)) || '(unknown)';
          const current = acc[screen] ?? { screen, views: 0, users: 0 };
          current.views += toNumber(row.views);
          current.users += toNumber(row.users);
          acc[screen] = current;
          return acc;
        },
        {},
      ),
    ).sort((a, b) => b.views - a.views),
    productFunnels,
    productTrend: productTrendRows.map((row) => ({
      day: toStringValue(row.day).slice(0, 10),
      auth: toNumber(row.auth),
      log: toNumber(row.log),
      records: toNumber(row.records),
      money: toNumber(row.money),
      support: toNumber(row.support),
    })),
    platforms: platformRows.map((row) => ({
      platform: toStringValue(row.platform) || 'unknown',
      users: toNumber(row.users),
      events: toNumber(row.events),
    })),
    productRecent: productRecentRows.map(mapRecent),
    devices: devices.map((row) => ({
      device: toStringValue(row.device) || 'Unknown',
      users: toNumber(row.users),
      events: toNumber(row.events),
    })),
    browsers: browsers.map((row) => ({
      browser: toStringValue(row.browser) || 'Unknown',
      users: toNumber(row.users),
      events: toNumber(row.events),
    })),
    operatingSystems: operatingSystems.map((row) => ({
      os: toStringValue(row.os) || 'Unknown',
      users: toNumber(row.users),
      events: toNumber(row.events),
    })),
    referrers: referrers.map((row) => ({
      referrer: toStringValue(row.referrer) || '(direct)',
      users: toNumber(row.users),
      events: toNumber(row.events),
    })),
    roles: roles.map((row) => ({
      role: toStringValue(row.role) || 'unknown',
      users: toNumber(row.users),
      events: toNumber(row.events),
    })),
    recentEvents: recentEvents.map(mapRecent),
    people: people.map((row) => ({
      distinctId: toStringValue(row.distinct_id),
      seaJourneyUserId: toStringValue(row.seajourney_user_id),
      email: toStringValue(row.email),
      personRole: toStringValue(row.person_role),
      anonymous: row.anonymous === true || row.anonymous === 1,
      events: toNumber(row.events),
      pageviews: toNumber(row.pageviews),
      exceptions: toNumber(row.exceptions),
      firstSeen: toStringValue(row.first_seen),
      lastSeen: toStringValue(row.last_seen),
      matchedUser: null,
    })),
    exceptions: exceptions.map((row) => ({
      timestamp: toStringValue(row.timestamp),
      distinctId: toStringValue(row.distinct_id),
      email: toStringValue(row.email),
      type: toStringValue(row.exception_type) || '(unknown)',
      message: toStringValue(row.exception_message) || '(no message)',
      source: toStringValue(row.source),
      level: toStringValue(row.level),
      path: toStringValue(row.path),
      browser: toStringValue(row.browser),
      os: toStringValue(row.os),
      stack: toStringValue(row.stack),
      issueId: toStringValue(row.issue_id),
      matchedUser: null,
    })),
    exceptionGroups: exceptionGroups.map((row) => ({
      type: toStringValue(row.exception_type) || '(unknown)',
      message: toStringValue(row.exception_message) || '(no message)',
      occurrences: toNumber(row.occurrences),
      users: toNumber(row.users),
      lastSeen: toStringValue(row.last_seen),
    })),
    countries: countries.map((row) => ({
      country: toStringValue(row.country) || 'Unknown',
      countryCode: toStringValue(row.country_code) || 'XX',
      users: toNumber(row.users),
      events: toNumber(row.events),
    })),
    locations: locations
      .map((row) => ({
        lat: toNumber(row.lat),
        lng: toNumber(row.lng),
        city: toStringValue(row.city),
        country: toStringValue(row.country),
        countryCode: toStringValue(row.country_code),
        users: toNumber(row.users),
        events: toNumber(row.events),
      }))
      .filter((row) => Number.isFinite(row.lat) && Number.isFinite(row.lng)),
    locatedPeople: locatedPeople
      .map((row) => ({
        distinctId: toStringValue(row.distinct_id),
        email: toStringValue(row.email),
        city: toStringValue(row.city),
        country: toStringValue(row.country),
        countryCode: toStringValue(row.country_code),
        lat: toNumber(row.lat),
        lng: toNumber(row.lng),
        events: toNumber(row.events),
        lastSeen: toStringValue(row.last_seen),
        matchedUser: null,
      }))
      .filter((row) => Number.isFinite(row.lat) && Number.isFinite(row.lng)),
  };
}

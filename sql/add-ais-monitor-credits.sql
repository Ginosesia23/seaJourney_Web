-- Aggregate Datalastic credits (ais_fetch_log.provider_credits_used) in monitor RPCs.
-- Safe to re-run. Depends on sql/add-ais-fetch-log-monitoring.sql (+ timeseries buckets).
--
-- NOTE: Postgres cannot change OUT columns via CREATE OR REPLACE — drop first.

-- ─── Request stats: include credit totals ─────────────────────────────────────

DROP FUNCTION IF EXISTS public.admin_ais_monitor_request_stats(timestamptz, timestamptz, uuid);

CREATE OR REPLACE FUNCTION public.admin_ais_monitor_request_stats(
  p_from timestamptz,
  p_to timestamptz,
  p_vessel_id uuid DEFAULT NULL
)
RETURNS TABLE (
  total bigint,
  succeeded bigint,
  failed bigint,
  avg_response_ms numeric,
  p95_response_ms numeric,
  rate_limited bigint,
  auth_failed bigint,
  server_errors bigint,
  network_errors bigint,
  distinct_vessels bigint,
  last_request_at timestamptz,
  last_success_at timestamptz,
  credits_total numeric,
  credits_known bigint
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE l.success)::bigint,
    count(*) FILTER (WHERE NOT l.success)::bigint,
    round(avg(l.response_time_ms)::numeric, 0),
    round((percentile_cont(0.95) WITHIN GROUP (ORDER BY l.response_time_ms))::numeric, 0),
    count(*) FILTER (WHERE l.response_status = 429)::bigint,
    count(*) FILTER (WHERE l.response_status IN (401, 403))::bigint,
    count(*) FILTER (WHERE l.response_status >= 500)::bigint,
    count(*) FILTER (WHERE NOT l.success AND l.response_status IS NULL)::bigint,
    count(DISTINCT l.vessel_id)::bigint,
    max(l.requested_at),
    max(l.requested_at) FILTER (WHERE l.success),
    coalesce(sum(l.provider_credits_used), 0)::numeric,
    count(*) FILTER (WHERE l.provider_credits_used IS NOT NULL)::bigint
  FROM public.ais_fetch_log l
  WHERE l.cached_or_api = 'api'
    AND l.provider_called IS DISTINCT FROM false
    AND l.requested_at >= p_from
    AND l.requested_at < p_to
    AND (p_vessel_id IS NULL OR l.vessel_id = p_vessel_id);
$$;

-- ─── Timeseries: credits per bucket (keeps 15min|hour|6hour|day) ──────────────

DROP FUNCTION IF EXISTS public.admin_ais_monitor_timeseries(timestamptz, timestamptz, text, uuid);

CREATE OR REPLACE FUNCTION public.admin_ais_monitor_timeseries(
  p_from timestamptz,
  p_to timestamptz,
  p_bucket text DEFAULT 'hour',
  p_vessel_id uuid DEFAULT NULL
)
RETURNS TABLE (
  bucket_start timestamptz,
  total bigint,
  succeeded bigint,
  failed bigint,
  avg_response_ms numeric,
  credits_total numeric
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH params AS (
    SELECT
      CASE lower(coalesce(p_bucket, 'hour'))
        WHEN '15min' THEN interval '15 minutes'
        WHEN '15m' THEN interval '15 minutes'
        WHEN '6hour' THEN interval '6 hours'
        WHEN '6h' THEN interval '6 hours'
        WHEN 'day' THEN interval '1 day'
        ELSE interval '1 hour'
      END AS step,
      timestamptz '2000-01-01 00:00:00+00' AS origin
  ),
  buckets AS (
    SELECT generate_series(
      date_bin((SELECT step FROM params), p_from, (SELECT origin FROM params)),
      p_to,
      (SELECT step FROM params)
    ) AS bucket_start
  ),
  agg AS (
    SELECT
      date_bin(
        (SELECT step FROM params),
        l.requested_at,
        (SELECT origin FROM params)
      ) AS bucket_start,
      count(*)::bigint AS total,
      count(*) FILTER (WHERE l.success)::bigint AS succeeded,
      count(*) FILTER (WHERE NOT l.success)::bigint AS failed,
      round(avg(l.response_time_ms)::numeric, 0) AS avg_response_ms,
      coalesce(sum(l.provider_credits_used), 0)::numeric AS credits_total
    FROM public.ais_fetch_log l
    WHERE l.cached_or_api = 'api'
      AND l.provider_called IS DISTINCT FROM false
      AND l.requested_at >= p_from
      AND l.requested_at < p_to
      AND (p_vessel_id IS NULL OR l.vessel_id = p_vessel_id)
    GROUP BY 1
  )
  SELECT
    b.bucket_start,
    coalesce(a.total, 0),
    coalesce(a.succeeded, 0),
    coalesce(a.failed, 0),
    a.avg_response_ms,
    coalesce(a.credits_total, 0)
  FROM buckets b
  LEFT JOIN agg a ON a.bucket_start = b.bucket_start
  ORDER BY b.bucket_start;
$$;

REVOKE ALL ON FUNCTION public.admin_ais_monitor_request_stats(timestamptz, timestamptz, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_ais_monitor_request_stats(timestamptz, timestamptz, uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.admin_ais_monitor_timeseries(timestamptz, timestamptz, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_ais_monitor_timeseries(timestamptz, timestamptz, text, uuid)
  TO service_role;

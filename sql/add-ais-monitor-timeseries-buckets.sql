-- Finer AIS monitor timeseries buckets: 15min | hour | 6hour | day.
-- Safe to re-run. Replaces public.admin_ais_monitor_timeseries.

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
  avg_response_ms numeric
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
      round(avg(l.response_time_ms)::numeric, 0) AS avg_response_ms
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
    a.avg_response_ms
  FROM buckets b
  LEFT JOIN agg a ON a.bucket_start = b.bucket_start
  ORDER BY b.bucket_start;
$$;

COMMENT ON FUNCTION public.admin_ais_monitor_timeseries(timestamptz, timestamptz, text, uuid) IS
  'AIS provider request volume by bucket (15min|hour|6hour|day). Cached reads excluded.';

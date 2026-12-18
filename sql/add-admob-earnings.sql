-- AdMob estimated earnings cache for the admin dashboard.
-- Daily cron (and manual admin sync) upserts rows from the AdMob Reporting API.
-- Run once in the Supabase SQL editor.

CREATE TABLE IF NOT EXISTS public.admob_earnings_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date date NOT NULL,
  -- Empty string = account-level rollup for that day; otherwise AdMob app id.
  app_id text NOT NULL DEFAULT '',
  app_name text,
  currency_code text NOT NULL DEFAULT 'USD',
  estimated_earnings_micros bigint NOT NULL DEFAULT 0 CHECK (estimated_earnings_micros >= 0),
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  clicks bigint NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  ad_requests bigint NOT NULL DEFAULT 0 CHECK (ad_requests >= 0),
  matched_requests bigint NOT NULL DEFAULT 0 CHECK (matched_requests >= 0),
  synced_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admob_earnings_daily_unique UNIQUE (report_date, app_id)
);

COMMENT ON TABLE public.admob_earnings_daily IS
  'Cached AdMob network report (estimated earnings). Written by cron/service role; admin UI reads via /api/admin/admob/*.';

CREATE INDEX IF NOT EXISTS admob_earnings_daily_date_idx
  ON public.admob_earnings_daily (report_date DESC);

CREATE INDEX IF NOT EXISTS admob_earnings_daily_app_date_idx
  ON public.admob_earnings_daily (app_id, report_date DESC);

CREATE TABLE IF NOT EXISTS public.admob_sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'failed', 'dry_run')),
  start_date date,
  end_date date,
  rows_upserted integer NOT NULL DEFAULT 0,
  error text,
  triggered_by text NOT NULL DEFAULT 'cron'
);

COMMENT ON TABLE public.admob_sync_runs IS
  'Ops log for AdMob earnings sync (cron or admin-triggered).';

CREATE INDEX IF NOT EXISTS admob_sync_runs_started_idx
  ON public.admob_sync_runs (started_at DESC);

ALTER TABLE public.admob_earnings_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admob_sync_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can select admob_earnings_daily"
  ON public.admob_earnings_daily;
CREATE POLICY "Admins can select admob_earnings_daily"
ON public.admob_earnings_daily
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.role = 'admin'
  )
);

DROP POLICY IF EXISTS "Admins can select admob_sync_runs"
  ON public.admob_sync_runs;
CREATE POLICY "Admins can select admob_sync_runs"
ON public.admob_sync_runs
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.role = 'admin'
  )
);

-- Writes go through supabaseAdmin (service role); no INSERT/UPDATE for authenticated.
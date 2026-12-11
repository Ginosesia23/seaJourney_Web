-- Monthly sea-time recap email preference + send audit / idempotency.

BEGIN;

ALTER TABLE public.app_user_notification_preferences
  ADD COLUMN IF NOT EXISTS email_monthly_recap BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.app_user_notification_preferences.email_monthly_recap IS
  'Opt-in for personalized monthly sea-time recap emails. true = send; false = skip. Missing row = opted in.';

CREATE TABLE IF NOT EXISTS public.monthly_recap_email_sends (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  month_key    TEXT NOT NULL, -- YYYY-MM
  subject      TEXT,
  sent_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  dry_run      BOOLEAN NOT NULL DEFAULT false,
  stats_json   JSONB,
  UNIQUE (user_id, month_key)
);

CREATE INDEX IF NOT EXISTS monthly_recap_email_sends_month_key_idx
  ON public.monthly_recap_email_sends (month_key DESC);

ALTER TABLE public.monthly_recap_email_sends ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage monthly_recap_email_sends"
  ON public.monthly_recap_email_sends;
CREATE POLICY "Admins manage monthly_recap_email_sends"
  ON public.monthly_recap_email_sends
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND u.role = 'admin'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND u.role = 'admin'
    )
  );

COMMIT;

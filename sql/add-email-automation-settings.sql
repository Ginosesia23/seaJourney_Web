-- Global admin toggles for automated (cron) emails.
-- Manual admin preview / limited send on the Email page is unaffected.

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_email_automation_settings (
  id                         SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  monthly_crew_recap_enabled BOOLEAN NOT NULL DEFAULT true,
  -- Reserved for future automated campaigns (default on when added).
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by                 UUID REFERENCES public.users(id) ON DELETE SET NULL
);

COMMENT ON TABLE public.app_email_automation_settings IS
  'Singleton row (id=1): admin on/off switches for automated email campaigns.';

INSERT INTO public.app_email_automation_settings (id, monthly_crew_recap_enabled)
VALUES (1, true)
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_app_email_automation_settings_updated_at
  ON public.app_email_automation_settings;
CREATE TRIGGER trg_app_email_automation_settings_updated_at
BEFORE UPDATE ON public.app_email_automation_settings
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.app_email_automation_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage email automation settings"
  ON public.app_email_automation_settings;
CREATE POLICY "Admins manage email automation settings"
  ON public.app_email_automation_settings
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

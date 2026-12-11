-- Email preference for product updates / admin announcements.
-- Missing row or true = opted in. false = do not send marketing/update emails.
-- Transactional mail (invites, billing, sea-time) is unaffected.

BEGIN;

ALTER TABLE public.app_user_notification_preferences
  ADD COLUMN IF NOT EXISTS email_product_updates BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.app_user_notification_preferences.email_product_updates IS
  'Opt-in for admin product-update / announcement emails. true = send; false = skip. Transactional emails ignore this.';

-- Lightweight send audit for admin email tool.
CREATE TABLE IF NOT EXISTS public.admin_email_sends (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sent_by         UUID REFERENCES public.users(id) ON DELETE SET NULL,
  audience        TEXT NOT NULL,
  subject         TEXT NOT NULL,
  body_preview    TEXT,
  recipient_count INTEGER NOT NULL DEFAULT 0,
  sent_count      INTEGER NOT NULL DEFAULT 0,
  skipped_opt_out INTEGER NOT NULL DEFAULT 0,
  skipped_no_email INTEGER NOT NULL DEFAULT 0,
  failed_count    INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_email_sends_created_at_idx
  ON public.admin_email_sends (created_at DESC);

ALTER TABLE public.admin_email_sends ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage admin_email_sends"
  ON public.admin_email_sends;
CREATE POLICY "Admins manage admin_email_sends"
  ON public.admin_email_sends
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

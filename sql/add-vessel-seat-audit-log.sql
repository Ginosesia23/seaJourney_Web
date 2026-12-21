-- Vessel seat change audit log (admin + sync trail)
-- Run in Supabase SQL editor.

CREATE TABLE IF NOT EXISTS public.vessel_seat_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vessel_id uuid NOT NULL REFERENCES public.vessels(id) ON DELETE CASCADE,
  actor_user_id uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  previous_count integer NOT NULL DEFAULT 0,
  next_count integer NOT NULL DEFAULT 0,
  reason text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vessel_seat_audit_log_vessel_created_idx
  ON public.vessel_seat_audit_log (vessel_id, created_at DESC);

COMMENT ON TABLE public.vessel_seat_audit_log IS
  'Audit trail when billable vessel crew seat count changes (Stripe quantity sync).';

-- Realtime help-message threads for Feedback / Messages.
-- Safe to re-run. Matches the app schema and adds admin policies for the web dashboard.
--
-- After running:
--   1. Dashboard → Database → Replication: ensure `feedback_messages` is enabled
--   2. Redeploy / refresh the web app

-- ─── Table ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.feedback_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feedback_id UUID NOT NULL REFERENCES public.feedback(id) ON DELETE CASCADE,
  sender_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('user', 'admin')),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS feedback_messages_feedback_id_created_idx
  ON public.feedback_messages (feedback_id, created_at ASC);

COMMENT ON TABLE public.feedback_messages IS
  'Chat messages for a feedback/support thread; realtime-enabled.';

-- ─── RLS ──────────────────────────────────────────────────────────────────────

ALTER TABLE public.feedback_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own feedback messages"
  ON public.feedback_messages;
DROP POLICY IF EXISTS "Users insert own feedback messages"
  ON public.feedback_messages;
DROP POLICY IF EXISTS "Admins read all feedback messages"
  ON public.feedback_messages;
DROP POLICY IF EXISTS "Admins insert feedback messages"
  ON public.feedback_messages;

-- Participants can read messages on their threads.
CREATE POLICY "Users read own feedback messages"
ON public.feedback_messages
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.feedback f
    WHERE f.id = feedback_id
      AND (f.user_id = auth.uid() OR f.recipient_id = auth.uid())
  )
);

-- Users may only post as themselves on threads they participate in.
CREATE POLICY "Users insert own feedback messages"
ON public.feedback_messages
FOR INSERT
TO authenticated
WITH CHECK (
  sender_role = 'user'
  AND sender_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.feedback f
    WHERE f.id = feedback_id
      AND (f.user_id = auth.uid() OR f.recipient_id = auth.uid())
  )
);

-- Admins can read every thread (web dashboard).
CREATE POLICY "Admins read all feedback messages"
ON public.feedback_messages
FOR SELECT
TO authenticated
USING (public.is_admin_user_safe());

-- Admins can post as admin on any thread.
CREATE POLICY "Admins insert feedback messages"
ON public.feedback_messages
FOR INSERT
TO authenticated
WITH CHECK (
  public.is_admin_user_safe()
  AND sender_role = 'admin'
  AND sender_id = auth.uid()
);

GRANT SELECT, INSERT ON public.feedback_messages TO authenticated;
GRANT ALL ON public.feedback_messages TO service_role;

-- ─── Realtime ─────────────────────────────────────────────────────────────────

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.feedback_messages;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

-- ─── Sync triggers (keep legacy feedback columns + seed chat) ─────────────────

CREATE OR REPLACE FUNCTION public.feedback_seed_first_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.message IS NULL OR btrim(NEW.message) = '' THEN
    RETURN NEW;
  END IF;

  IF NEW.recipient_id IS NULL THEN
    INSERT INTO public.feedback_messages (feedback_id, sender_id, sender_role, body, created_at)
    VALUES (
      NEW.id,
      NEW.user_id,
      'user',
      btrim(NEW.message),
      COALESCE(NEW.created_at, now())
    );
  ELSIF NEW.admin_response IS NULL OR btrim(NEW.admin_response) = '' THEN
    INSERT INTO public.feedback_messages (feedback_id, sender_id, sender_role, body, created_at)
    VALUES (
      NEW.id,
      NULL,
      'admin',
      btrim(NEW.message),
      COALESCE(NEW.created_at, now())
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_feedback_seed_first_message ON public.feedback;
CREATE TRIGGER trg_feedback_seed_first_message
AFTER INSERT ON public.feedback
FOR EACH ROW
EXECUTE FUNCTION public.feedback_seed_first_message();

-- When admin_response changes, append a team bubble unless chat already has that body
-- (avoids duplicates when the web app inserts into feedback_messages then mirrors admin_response).
CREATE OR REPLACE FUNCTION public.feedback_sync_admin_response_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.admin_response IS NOT NULL
     AND btrim(NEW.admin_response) <> ''
     AND (
       TG_OP = 'INSERT'
       OR OLD.admin_response IS DISTINCT FROM NEW.admin_response
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.feedback_messages m
       WHERE m.feedback_id = NEW.id
         AND m.sender_role = 'admin'
         AND m.body = btrim(NEW.admin_response)
         AND m.created_at > now() - interval '2 minutes'
     ) THEN
    INSERT INTO public.feedback_messages (feedback_id, sender_id, sender_role, body, created_at)
    VALUES (
      NEW.id,
      NEW.responded_by,
      'admin',
      btrim(NEW.admin_response),
      COALESCE(NEW.admin_response_at, now())
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_feedback_sync_admin_response ON public.feedback;
CREATE TRIGGER trg_feedback_sync_admin_response
AFTER INSERT OR UPDATE OF admin_response ON public.feedback
FOR EACH ROW
EXECUTE FUNCTION public.feedback_sync_admin_response_message();

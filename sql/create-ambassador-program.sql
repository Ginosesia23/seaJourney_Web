-- Ambassador program: separate from school partner_promo_codes.
-- Attribution + 25% recurring commission (12 paid months), 30-day hold, £50 rolling payout.
-- Run once in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- Ambassadors
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ambassadors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  payment_notes text,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'ended', 'forfeited')),
  ended_at timestamptz,
  forfeit_reason text,
  commission_rate numeric(5, 4) NOT NULL DEFAULT 0.2500
    CHECK (commission_rate > 0 AND commission_rate <= 1),
  payout_minimum_gbp numeric(12, 2) NOT NULL DEFAULT 50
    CHECK (payout_minimum_gbp >= 0),
  hold_days integer NOT NULL DEFAULT 30 CHECK (hold_days >= 0),
  attribution_window_days integer NOT NULL DEFAULT 60 CHECK (attribution_window_days > 0),
  max_paid_months integer NOT NULL DEFAULT 12 CHECK (max_paid_months > 0 AND max_paid_months <= 36),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ambassadors_email_unique
  ON public.ambassadors (lower(btrim(email)));

CREATE INDEX IF NOT EXISTS ambassadors_status_idx
  ON public.ambassadors (status);

COMMENT ON TABLE public.ambassadors IS
  'Commission ambassadors. Separate from school partner promo codes.';

-- ---------------------------------------------------------------------------
-- Codes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ambassador_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ambassador_id uuid NOT NULL REFERENCES public.ambassadors (id) ON DELETE CASCADE,
  code text NOT NULL,
  reward_tier text NOT NULL DEFAULT 'premium',
  reward_days integer NOT NULL DEFAULT 30
    CHECK (reward_days > 0 AND reward_days <= 365),
  is_active boolean NOT NULL DEFAULT true,
  redemption_count integer NOT NULL DEFAULT 0 CHECK (redemption_count >= 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ambassador_codes_code_unique
  ON public.ambassador_codes (upper(btrim(code)));

CREATE INDEX IF NOT EXISTS ambassador_codes_ambassador_idx
  ON public.ambassador_codes (ambassador_id);

COMMENT ON TABLE public.ambassador_codes IS
  'Signup codes for ambassadors. Grant 30d Premium trial + commission attribution.';

-- ---------------------------------------------------------------------------
-- Attributions (last-touch, one per referred user)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ambassador_attributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  ambassador_id uuid NOT NULL REFERENCES public.ambassadors (id) ON DELETE CASCADE,
  code_id uuid NOT NULL REFERENCES public.ambassador_codes (id) ON DELETE RESTRICT,
  attributed_at timestamptz NOT NULL DEFAULT now(),
  trial_period_end timestamptz,
  -- Set true on first paid invoice (amount > 0) within attribution window.
  -- Free promo month never accrues; eligible unlocks paid months 1–12.
  commission_eligible boolean NOT NULL DEFAULT false,
  commission_eligible_at timestamptz,
  UNIQUE (user_id)
);

CREATE INDEX IF NOT EXISTS ambassador_attributions_ambassador_idx
  ON public.ambassador_attributions (ambassador_id, attributed_at DESC);

CREATE INDEX IF NOT EXISTS ambassador_attributions_code_idx
  ON public.ambassador_attributions (code_id);

COMMENT ON TABLE public.ambassador_attributions IS
  'Last-touch ambassador attribution per user. 60-day window to first paid conversion.';

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS ambassador_code_id uuid REFERENCES public.ambassador_codes (id) ON DELETE SET NULL;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS ambassador_id uuid REFERENCES public.ambassadors (id) ON DELETE SET NULL;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS ambassador_attributed_at timestamptz;

-- ---------------------------------------------------------------------------
-- Payouts (created before attaching events)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ambassador_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ambassador_id uuid NOT NULL REFERENCES public.ambassadors (id) ON DELETE CASCADE,
  period_label text NOT NULL,
  amount_gbp numeric(12, 2) NOT NULL CHECK (amount_gbp >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'cancelled')),
  proof_payload jsonb,
  proof_sent_at timestamptz,
  sent_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS ambassador_payouts_ambassador_idx
  ON public.ambassador_payouts (ambassador_id, created_at DESC);

COMMENT ON TABLE public.ambassador_payouts IS
  'Monthly ambassador payout batches with proof payload for email statements.';

-- ---------------------------------------------------------------------------
-- Commission ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ambassador_commission_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ambassador_id uuid NOT NULL REFERENCES public.ambassadors (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  attribution_id uuid NOT NULL REFERENCES public.ambassador_attributions (id) ON DELETE CASCADE,
  stripe_invoice_id text NOT NULL,
  stripe_payment_intent_id text,
  gross_gbp numeric(12, 2) NOT NULL CHECK (gross_gbp >= 0),
  commission_gbp numeric(12, 2) NOT NULL CHECK (commission_gbp >= 0),
  commission_rate numeric(5, 4) NOT NULL,
  paid_month_index integer NOT NULL CHECK (paid_month_index >= 1 AND paid_month_index <= 36),
  status text NOT NULL DEFAULT 'held'
    CHECK (status IN ('held', 'payable', 'paid', 'clawed_back', 'forfeited')),
  invoice_paid_at timestamptz NOT NULL,
  hold_until timestamptz NOT NULL,
  payout_id uuid REFERENCES public.ambassador_payouts (id) ON DELETE SET NULL,
  clawed_back_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stripe_invoice_id)
);

CREATE INDEX IF NOT EXISTS ambassador_commission_events_ambassador_status_idx
  ON public.ambassador_commission_events (ambassador_id, status);

CREATE INDEX IF NOT EXISTS ambassador_commission_events_hold_idx
  ON public.ambassador_commission_events (status, hold_until)
  WHERE status = 'held';

CREATE INDEX IF NOT EXISTS ambassador_commission_events_user_idx
  ON public.ambassador_commission_events (user_id, paid_month_index);

COMMENT ON TABLE public.ambassador_commission_events IS
  'Per-invoice commission accruals. held → payable after hold_days; clawed_back on refund.';

-- ---------------------------------------------------------------------------
-- Redeem RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_ambassador_code(
  p_user_id uuid,
  p_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_normalized text;
  v_code public.ambassador_codes%ROWTYPE;
  v_ambassador public.ambassadors%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_period_end timestamptz;
  v_existing public.ambassador_attributions%ROWTYPE;
  v_was_new boolean := false;
BEGIN
  v_normalized := upper(btrim(COALESCE(p_code, '')));
  IF v_normalized = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Code is required');
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'User not found');
  END IF;

  SELECT * INTO v_code
  FROM public.ambassador_codes
  WHERE upper(btrim(code)) = v_normalized
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Invalid code');
  END IF;

  IF NOT v_code.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This code is no longer active');
  END IF;

  SELECT * INTO v_ambassador
  FROM public.ambassadors
  WHERE id = v_code.ambassador_id
  FOR UPDATE;

  IF NOT FOUND OR v_ambassador.status = 'forfeited' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This ambassador program is no longer active');
  END IF;

  IF v_ambassador.status = 'ended' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This ambassador code is closed to new signups');
  END IF;

  -- Self-referral block
  IF v_ambassador.user_id IS NOT NULL AND v_ambassador.user_id = p_user_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You cannot use your own ambassador code');
  END IF;
  IF lower(btrim(COALESCE(v_user.email, ''))) = lower(btrim(v_ambassador.email)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You cannot use your own ambassador code');
  END IF;

  IF COALESCE(v_user.stripe_subscription_id, '') <> '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This account already has a paid subscription');
  END IF;

  SELECT * INTO v_existing
  FROM public.ambassador_attributions
  WHERE user_id = p_user_id;

  IF FOUND AND v_existing.code_id = v_code.id THEN
    RETURN jsonb_build_object(
      'ok', true,
      'alreadyRedeemed', true,
      'type', 'ambassador',
      'ambassadorName', v_ambassador.name,
      'rewardTier', v_code.reward_tier,
      'periodEnd', v_existing.trial_period_end
    );
  END IF;

  v_period_end := now() + make_interval(days => v_code.reward_days);

  -- Grant / refresh complimentary Premium trial (DB-only, no Stripe).
  UPDATE public.users
  SET
    subscription_tier = v_code.reward_tier,
    subscription_status = 'active',
    current_period_end = v_period_end,
    cancel_at_period_end = true,
    ambassador_code_id = v_code.id,
    ambassador_id = v_ambassador.id,
    ambassador_attributed_at = now()
  WHERE id = p_user_id;

  IF v_existing.id IS NOT NULL THEN
    -- Last-touch: replace prior ambassador attribution (reset eligibility).
    UPDATE public.ambassador_attributions
    SET
      ambassador_id = v_ambassador.id,
      code_id = v_code.id,
      attributed_at = now(),
      trial_period_end = v_period_end,
      commission_eligible = false,
      commission_eligible_at = NULL
    WHERE user_id = p_user_id;
  ELSE
    INSERT INTO public.ambassador_attributions (
      user_id, ambassador_id, code_id, attributed_at, trial_period_end
    ) VALUES (
      p_user_id, v_ambassador.id, v_code.id, now(), v_period_end
    );
    v_was_new := true;
  END IF;

  UPDATE public.ambassador_codes
  SET
    redemption_count = redemption_count + 1,
    updated_at = now()
  WHERE id = v_code.id;

  RETURN jsonb_build_object(
    'ok', true,
    'alreadyRedeemed', false,
    'type', 'ambassador',
    'ambassadorName', v_ambassador.name,
    'rewardTier', v_code.reward_tier,
    'rewardDays', v_code.reward_days,
    'periodEnd', v_period_end,
    'newAttribution', v_was_new
  );
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_ambassador_code(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_ambassador_code(uuid, text) TO postgres, service_role;

-- Apply signup code from auth metadata: ambassador first, then partner school code.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_code text;
  v_amb jsonb;
BEGIN
  INSERT INTO public.users (
    id,
    email,
    username,
    first_name,
    last_name,
    position,
    registration_date,
    role,
    subscription_tier,
    subscription_status
  )
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'username', 'user_' || SUBSTRING(NEW.id::text, 1, 8)),
    COALESCE(NEW.raw_user_meta_data->>'firstName', ''),
    COALESCE(NEW.raw_user_meta_data->>'lastName', ''),
    COALESCE(NEW.raw_user_meta_data->>'position', NULL),
    NOW(),
    COALESCE(NEW.raw_user_meta_data->>'role', 'crew'),
    'free',
    'inactive'
  )
  ON CONFLICT (id) DO NOTHING;

  v_code := COALESCE(NEW.raw_user_meta_data->>'promoCode', '');
  IF v_code <> '' THEN
    v_amb := public.redeem_ambassador_code(NEW.id, v_code);
    IF COALESCE((v_amb->>'ok')::boolean, false) IS NOT TRUE
       AND COALESCE(v_amb->>'error', '') = 'Invalid code' THEN
      PERFORM public.redeem_partner_promo_code(NEW.id, v_code);
    END IF;
  END IF;

  -- Manual-email ambassadors: link when the new account email matches.
  UPDATE public.ambassadors
  SET
    user_id = NEW.id,
    updated_at = now()
  WHERE user_id IS NULL
    AND lower(btrim(email)) = lower(btrim(COALESCE(NEW.email, '')));

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ---------------------------------------------------------------------------
-- RLS (admin read; writes via service role)
-- ---------------------------------------------------------------------------
ALTER TABLE public.ambassadors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ambassador_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ambassador_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ambassador_commission_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ambassador_payouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can select ambassadors" ON public.ambassadors;
CREATE POLICY "Admins can select ambassadors"
ON public.ambassadors FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'));

DROP POLICY IF EXISTS "Admins can select ambassador_codes" ON public.ambassador_codes;
CREATE POLICY "Admins can select ambassador_codes"
ON public.ambassador_codes FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'));

DROP POLICY IF EXISTS "Admins can select ambassador_attributions" ON public.ambassador_attributions;
CREATE POLICY "Admins can select ambassador_attributions"
ON public.ambassador_attributions FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'));

DROP POLICY IF EXISTS "Admins can select ambassador_commission_events" ON public.ambassador_commission_events;
CREATE POLICY "Admins can select ambassador_commission_events"
ON public.ambassador_commission_events FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'));

DROP POLICY IF EXISTS "Admins can select ambassador_payouts" ON public.ambassador_payouts;
CREATE POLICY "Admins can select ambassador_payouts"
ON public.ambassador_payouts FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'));

-- Ambassador codes are crew-only (Premium trial / commission attribution).
-- Vessel accounts must not redeem them at signup or via /api/promo-codes/redeem.
-- Run in Supabase SQL editor.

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
  v_role text;
BEGIN
  v_normalized := upper(btrim(COALESCE(p_code, '')));
  IF v_normalized = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Code is required');
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'User not found');
  END IF;

  -- Crew-only: vessel (and vessel-linked) accounts cannot use ambassador codes.
  v_role := lower(btrim(COALESCE(v_user.role, 'crew')));
  IF v_role IN ('vessel', 'vesselmanager', 'vessel_manager') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Ambassador codes are for crew accounts only'
    );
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

COMMENT ON FUNCTION public.redeem_ambassador_code(uuid, text) IS
  'Applies an ambassador crew Premium trial. Rejects vessel accounts.';

-- Skip ambassador redeem on vessel signup (partner school codes also stay crew-only here).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_code text;
  v_amb jsonb;
  v_role text;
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

  v_role := lower(btrim(COALESCE(NEW.raw_user_meta_data->>'role', 'crew')));
  v_code := COALESCE(NEW.raw_user_meta_data->>'promoCode', '');

  -- Ambassador (and partner fallthrough) codes are for crew signups only.
  IF v_code <> '' AND v_role NOT IN ('vessel', 'vesselmanager', 'vessel_manager') THEN
    v_amb := public.redeem_ambassador_code(NEW.id, v_code);
    IF COALESCE((v_amb->>'ok')::boolean, false) IS NOT TRUE
       AND COALESCE(v_amb->>'error', '') = 'Invalid code' THEN
      PERFORM public.redeem_partner_promo_code(NEW.id, v_code);
    END IF;
  END IF;

  UPDATE public.ambassadors
  SET
    user_id = NEW.id,
    updated_at = now()
  WHERE user_id IS NULL
    AND lower(btrim(email)) = lower(btrim(COALESCE(NEW.email, '')));

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

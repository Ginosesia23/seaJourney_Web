-- Auto-link manual-email ambassadors when a matching SeaJourney account is created.
-- Safe to re-run. Only needed if create-ambassador-program.sql was already applied
-- before the auto-link clause was added to handle_new_user.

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

  UPDATE public.ambassadors
  SET
    user_id = NEW.id,
    updated_at = now()
  WHERE user_id IS NULL
    AND lower(btrim(email)) = lower(btrim(COALESCE(NEW.email, '')));

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
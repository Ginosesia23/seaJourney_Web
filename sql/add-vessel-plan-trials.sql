-- SeaJourney Standard / Plus: DB trials, one trial per vessel, history unlock after first paid invoice.
-- Run in Supabase SQL editor after reviewing.

ALTER TABLE public.vessels
  ADD COLUMN IF NOT EXISTS vessel_trial_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS vessel_trial_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS vessel_trial_tier text
    CHECK (
      vessel_trial_tier IS NULL
      OR vessel_trial_tier IN ('vessel_standard', 'vessel_plus')
    ),
  ADD COLUMN IF NOT EXISTS vessel_trial_consumed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vessel_first_paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS vessel_history_unlocked boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.vessels.vessel_trial_started_at IS
  'When the one-time DB trial began (after verified claim).';
COMMENT ON COLUMN public.vessels.vessel_trial_ends_at IS
  'Trial end (started + 30 days). Live AIS pauses if unpaid after this.';
COMMENT ON COLUMN public.vessels.vessel_trial_tier IS
  'Tier chosen for the single trial: vessel_standard | vessel_plus.';
COMMENT ON COLUMN public.vessels.vessel_trial_consumed IS
  'True once a trial has been started — no second trial on any tier.';
COMMENT ON COLUMN public.vessels.vessel_first_paid_at IS
  'Timestamp of first successful paid invoice (amount > 0).';
COMMENT ON COLUMN public.vessels.vessel_history_unlocked IS
  'AIS history import allowed when true; cleared if unlocking payment is refunded.';

-- Grandfather + Plus Premium inclusion flags on assignments.
ALTER TABLE public.vessel_assignments
  ADD COLUMN IF NOT EXISTS grandfather_crew_boost boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS plus_premium_included boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.vessel_assignments.grandfather_crew_boost IS
  'When true, keep prior crew feature boost until the next monthly seat renewal or assignment end.';
COMMENT ON COLUMN public.vessel_assignments.plus_premium_included IS
  'When true, this assignment includes crew Premium on Plus.';

-- Mark open assignments under legacy Premium+ vessel managers as grandfathered + included.
UPDATE public.vessel_assignments va
SET
  grandfather_crew_boost = true,
  plus_premium_included = true
WHERE va.end_date IS NULL
  AND COALESCE(va.grandfather_crew_boost, false) = false
  AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = va.user_id AND u.role = 'vessel')
  AND EXISTS (
    SELECT 1
    FROM public.vessels v
    JOIN public.users m ON m.id = v.vessel_manager_id
    WHERE v.id = va.vessel_id
      AND lower(COALESCE(m.subscription_tier, '')) IN (
        'vessel_basic',
        'vessel_pro',
        'vessel_fleet',
        'vessel_plus'
      )
  );

-- Migrate complimentary / testing vessel managers to Plus (no paying customers at ship time).
UPDATE public.users
SET subscription_tier = 'vessel_plus'
WHERE role = 'vessel'
  AND lower(COALESCE(subscription_tier, '')) IN (
    'vessel_lite',
    'vessel_basic',
    'vessel_pro',
    'vessel_fleet'
  )
  AND (
    is_testing IS TRUE
    OR COALESCE(stripe_subscription_id, '') = ''
  );

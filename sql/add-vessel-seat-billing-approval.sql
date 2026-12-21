-- Vessel signup bills the plan only. Crew seats start after the vessel
-- approves current crew or adds a new seat, then land on the next cycle.

ALTER TABLE public.vessel_assignments
  ADD COLUMN IF NOT EXISTS seat_billing_approved boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.vessel_assignments.seat_billing_approved IS
  'When true, this open assignment is a paid crew seat from the next seat billing cycle.';

-- Keep seats already on a paying vessel subscription. New or unpaid vessels
-- must approve current crew on the crew page before those seats are billed.
UPDATE public.vessel_assignments va
SET seat_billing_approved = true
WHERE va.end_date IS NULL
  AND COALESCE(va.seat_billing_approved, false) = false
  AND EXISTS (
    SELECT 1
    FROM public.vessels v
    JOIN public.users m ON m.id = v.vessel_manager_id
    WHERE v.id = va.vessel_id
      AND m.stripe_subscription_id IS NOT NULL
      AND lower(COALESCE(m.subscription_status, '')) IN ('active', 'trialing')
  );

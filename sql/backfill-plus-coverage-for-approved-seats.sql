-- Plus-mapped vessels, including legacy vessel_basic, require approved coverage
-- before a paid seat is billable. Keep already-approved seats covered.

INSERT INTO public.vessel_plan_coverage_requests (
  crew_user_id,
  vessel_id,
  vessel_name,
  vessel_manager_id,
  status,
  notes,
  reviewed_by,
  reviewed_at,
  vessel_notified_at
)
SELECT
  va.user_id,
  va.vessel_id,
  COALESCE(v.name, ''),
  v.vessel_manager_id,
  'approved',
  'Backfilled from an already approved crew seat',
  v.vessel_manager_id,
  NOW(),
  NOW()
FROM public.vessel_assignments va
JOIN public.vessels v ON v.id = va.vessel_id
JOIN public.users m ON m.id = v.vessel_manager_id
JOIN public.users c ON c.id = va.user_id
WHERE va.end_date IS NULL
  AND COALESCE(va.seat_billing_approved, false) = true
  AND COALESCE(c.role, 'crew') <> 'vessel'
  AND lower(COALESCE(m.subscription_tier, '')) IN (
    'vessel_plus',
    'vessel_basic',
    'vessel_pro',
    'vessel_fleet'
  )
ON CONFLICT (crew_user_id, vessel_id) DO UPDATE
SET
  status = 'approved',
  rejection_reason = NULL,
  reviewed_at = COALESCE(public.vessel_plan_coverage_requests.reviewed_at, NOW()),
  updated_at = NOW()
WHERE public.vessel_plan_coverage_requests.status <> 'approved';

UPDATE public.vessel_assignments va
SET plus_premium_included = true
FROM public.vessels v
JOIN public.users m ON m.id = v.vessel_manager_id
WHERE va.vessel_id = v.id
  AND va.end_date IS NULL
  AND COALESCE(va.seat_billing_approved, false) = true
  AND lower(COALESCE(m.subscription_tier, '')) IN (
    'vessel_plus',
    'vessel_basic',
    'vessel_pro',
    'vessel_fleet'
  );

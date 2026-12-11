-- Manual travel days on the vessel leave planner / onboard timeline.

CREATE TABLE IF NOT EXISTS public.crew_travel_days (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  crew_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  vessel_id UUID NOT NULL REFERENCES public.vessels(id) ON DELETE CASCADE,
  vessel_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  travel_date DATE NOT NULL,
  notes TEXT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT crew_travel_days_unique_day
    UNIQUE (vessel_id, crew_user_id, travel_date)
);

CREATE INDEX IF NOT EXISTS idx_crew_travel_days_crew_user_id
  ON public.crew_travel_days(crew_user_id);
CREATE INDEX IF NOT EXISTS idx_crew_travel_days_vessel_id
  ON public.crew_travel_days(vessel_id);
CREATE INDEX IF NOT EXISTS idx_crew_travel_days_date
  ON public.crew_travel_days(travel_date);

DROP TRIGGER IF EXISTS trg_crew_travel_days_updated_at ON public.crew_travel_days;
CREATE TRIGGER trg_crew_travel_days_updated_at
BEFORE UPDATE ON public.crew_travel_days
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.crew_travel_days ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Vessel managers can view travel days for their vessel crew"
ON public.crew_travel_days
FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid()
      AND users.role = 'vessel'
      AND users.active_vessel_id = crew_travel_days.vessel_id
  )
);

CREATE POLICY "Vessel managers can create travel days for their vessel crew"
ON public.crew_travel_days
FOR INSERT
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid()
      AND users.role = 'vessel'
      AND users.active_vessel_id = crew_travel_days.vessel_id
  )
  AND auth.uid() = vessel_user_id
);

CREATE POLICY "Vessel managers can update travel days for their vessel crew"
ON public.crew_travel_days
FOR UPDATE
USING (
  EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid()
      AND users.role = 'vessel'
      AND users.active_vessel_id = crew_travel_days.vessel_id
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid()
      AND users.role = 'vessel'
      AND users.active_vessel_id = crew_travel_days.vessel_id
  )
);

CREATE POLICY "Vessel managers can delete travel days for their vessel crew"
ON public.crew_travel_days
FOR DELETE
USING (
  EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid()
      AND users.role = 'vessel'
      AND users.active_vessel_id = crew_travel_days.vessel_id
  )
);

CREATE POLICY "Crew members can view own travel days"
ON public.crew_travel_days
FOR SELECT
USING (auth.uid() = crew_user_id);

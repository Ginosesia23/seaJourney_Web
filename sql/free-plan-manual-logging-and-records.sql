-- Crew Free: manual logging and online crew records.
-- Career progress and export stay on the limited vessel-covered app and paid plans.

UPDATE public.platform_feature_flags SET
  min_crew_tier = 'set:free,crew_limited,standard,premium,professional'
WHERE key = 'testimonials';

UPDATE public.platform_feature_flags SET
  min_crew_tier = 'set:crew_limited,standard,premium,professional'
WHERE key IN ('career_progress', 'export_reports');

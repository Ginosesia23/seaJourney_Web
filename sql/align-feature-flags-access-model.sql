-- Align platform feature flags with the Free/Paid crew + Standard/Plus vessel model.
-- Crew Free: testimonials / crew records. Career progress and basic export stay on crew_limited and paid.
-- Paid app: AIS, passage log, watch, visa, certificates, MCA apply, sea-time request.
-- Vessel Standard: live AIS, logbook, tracks, watches, documents. Plus: team roles and AIS history import.

UPDATE public.platform_feature_flags SET
  min_crew_tier = 'set:free,crew_limited,standard,premium,professional',
  min_vessel_tier = 'vessel_standard'
WHERE key = 'testimonials';

UPDATE public.platform_feature_flags SET
  min_crew_tier = 'set:crew_limited,standard,premium,professional',
  min_vessel_tier = 'vessel_standard'
WHERE key IN ('career_progress', 'export_reports');

UPDATE public.platform_feature_flags SET
  min_crew_tier = 'set:premium,professional,standard',
  min_vessel_tier = 'vessel_standard'
WHERE key IN (
  'passage_logbook',
  'passages_map',
  'ais_live_tracking',
  'visa_tracker',
  'bridge_watch_log',
  'watch_schedule',
  'certificates',
  'proof_of_service',
  'sea_time_request',
  'apply_tickets'
);

UPDATE public.platform_feature_flags SET
  min_vessel_tier = 'vessel_standard'
WHERE key IN ('crew_rotation', 'vessel_document_generator');

UPDATE public.platform_feature_flags SET
  min_vessel_tier = 'vessel_plus'
WHERE key IN ('vessel_team_accounts', 'ais_history_import');

UPDATE public.platform_feature_flags SET enabled = true
WHERE key = 'career_progress';

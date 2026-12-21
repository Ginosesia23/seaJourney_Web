-- AIS history import is included on SeaJourney Plus (and Crew Paid for personal history).
-- Standard vessels do not include it; a paid monthly add-on can be added later.

UPDATE public.platform_feature_flags SET
  min_vessel_tier = 'vessel_plus'
WHERE key = 'ais_history_import';

-- Allow crew (and vessels) to archive pre-platform documents that are not
-- tied to a SeaJourney vessel row — e.g. a scanned testimonial from before
-- the crew joined the platform.

BEGIN;

ALTER TABLE public.crew_record_documents
  ALTER COLUMN vessel_id DROP NOT NULL;

ALTER TABLE public.crew_record_documents
  ADD COLUMN IF NOT EXISTS external_vessel_name TEXT NULL;

COMMENT ON COLUMN public.crew_record_documents.external_vessel_name IS
  'Free-text vessel name when vessel_id is null (legacy / off-platform papers).';

ALTER TABLE public.crew_record_documents
  DROP CONSTRAINT IF EXISTS crew_record_documents_vessel_ref_chk;

ALTER TABLE public.crew_record_documents
  ADD CONSTRAINT crew_record_documents_vessel_ref_chk
  CHECK (
    vessel_id IS NOT NULL
    OR (external_vessel_name IS NOT NULL AND length(btrim(external_vessel_name)) > 0)
  );

COMMIT;

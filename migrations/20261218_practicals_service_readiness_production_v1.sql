-- The Hub Production schema predates the isolated Preview Practical schema.
-- Add only the integrated Service Readiness contract; do not install or expose
-- the retired hidden benchmark bank. Existing submissions and reviews remain.
ALTER TABLE public.specialist_capability_practical_evidence
  ADD COLUMN IF NOT EXISTS benchmark_run_id varchar,
  ADD COLUMN IF NOT EXISTS recording_duration_seconds integer,
  ADD COLUMN IF NOT EXISTS recording_started_before_reveal_attested boolean,
  ADD COLUMN IF NOT EXISTS recording_started_before_walkthrough_attested boolean,
  ADD COLUMN IF NOT EXISTS continuous_unedited_attested boolean,
  ADD COLUMN IF NOT EXISTS setup_tools_demonstrated_attested boolean,
  ADD COLUMN IF NOT EXISTS recording_retention_days smallint DEFAULT 90,
  ADD COLUMN IF NOT EXISTS recording_link_expires_at timestamptz DEFAULT (now() + interval '90 days'),
  ADD COLUMN IF NOT EXISTS recording_link_retired_at timestamptz;

ALTER TABLE public.specialist_capability_practical_evidence
  ALTER COLUMN recording_retention_days SET DEFAULT 90,
  ALTER COLUMN recording_link_expires_at SET DEFAULT (now() + interval '90 days'),
  ALTER COLUMN artifact_url DROP NOT NULL;

ALTER TABLE public.specialist_capability_practical_evidence
  DROP CONSTRAINT IF EXISTS specialist_capability_practical_evidence_proof_key_check;
ALTER TABLE public.specialist_capability_practical_evidence
  ADD CONSTRAINT specialist_capability_practical_evidence_proof_key_check
  CHECK (proof_key IN ('service_readiness','prepare','execute','evidence'));

ALTER TABLE public.specialist_capability_practical_evidence
  DROP CONSTRAINT IF EXISTS specialist_capability_practical_recording_retention_days_check;
ALTER TABLE public.specialist_capability_practical_evidence
  ADD CONSTRAINT specialist_capability_practical_recording_retention_days_check
  CHECK (recording_retention_days IS NULL OR recording_retention_days=90);

ALTER TABLE public.specialist_capability_practical_reviews
  ADD COLUMN IF NOT EXISTS benchmark_case_reviews jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS recording_verification jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_practical_recording_link_expiry
  ON public.specialist_capability_practical_evidence(recording_link_expires_at)
  WHERE artifact_url IS NOT NULL;

CREATE OR REPLACE FUNCTION private.validate_service_readiness_practical_submission()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $service_readiness_submission$
BEGIN
  IF NEW.proof_key IS DISTINCT FROM 'service_readiness' THEN RETURN NEW; END IF;
  IF NEW.proof_version IS DISTINCT FROM 1
    OR NEW.artifact_type IS DISTINCT FROM 'screen_video'
    OR NEW.artifact_url IS NULL
    OR NEW.no_real_student_data_confirmed IS DISTINCT FROM true
    OR NEW.recording_duration_seconds IS NULL
    OR NEW.recording_duration_seconds <= 0
    OR NEW.recording_started_before_walkthrough_attested IS DISTINCT FROM true
    OR NEW.continuous_unedited_attested IS DISTINCT FROM true
    OR NEW.setup_tools_demonstrated_attested IS DISTINCT FROM true
    OR NEW.recording_retention_days IS DISTINCT FROM 90
    OR NEW.recording_link_expires_at IS DISTINCT FROM NEW.submitted_at + interval '90 days'
    OR NEW.recording_link_retired_at IS NOT NULL
    OR NEW.benchmark_run_id IS NOT NULL
    OR NEW.execute_challenge_id IS NOT NULL
  THEN
    RAISE EXCEPTION 'Service Readiness requires one continuous private link with the approved 90-day retention and no legacy case-run links';
  END IF;
  RETURN NEW;
END;
$service_readiness_submission$;
REVOKE ALL ON FUNCTION private.validate_service_readiness_practical_submission() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_service_readiness_practical_submission ON public.specialist_capability_practical_evidence;
CREATE TRIGGER trg_service_readiness_practical_submission
  BEFORE INSERT ON public.specialist_capability_practical_evidence
  FOR EACH ROW EXECUTE FUNCTION private.validate_service_readiness_practical_submission();

CREATE OR REPLACE FUNCTION private.validate_service_readiness_practical_review()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $service_readiness_review$
DECLARE
  stored_evidence record;
  observed_seconds integer;
BEGIN
  SELECT e.proof_key,e.proof_version,e.rubric_version,e.recording_duration_seconds,
         e.recording_retention_days,e.recording_link_expires_at,e.submitted_at,
         e.artifact_url IS NOT NULL AS recording_link_present,
         e.no_real_student_data_confirmed,p.td_id
    INTO stored_evidence
    FROM public.specialist_capability_practical_evidence e
    JOIN public.tutor_assignments ta
      ON ta.id=e.tutor_assignment_id AND ta.tutor_id=e.tutor_id
    LEFT JOIN public.pods p ON p.id=ta.pod_id
   WHERE e.id=NEW.evidence_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Practical evidence is missing its assigned tutor relationship'; END IF;
  IF stored_evidence.proof_key IS DISTINCT FROM 'service_readiness' THEN RETURN NEW; END IF;

  IF stored_evidence.proof_version IS DISTINCT FROM 1
    OR NEW.reviewer_role IS DISTINCT FROM 'td'
    OR stored_evidence.td_id IS NULL
    OR NEW.reviewer_id IS DISTINCT FROM stored_evidence.td_id
    OR stored_evidence.no_real_student_data_confirmed IS DISTINCT FROM true
    OR NEW.rubric_version IS DISTINCT FROM stored_evidence.rubric_version
    OR jsonb_typeof(NEW.benchmark_case_reviews) IS DISTINCT FROM 'array'
    OR jsonb_array_length(NEW.benchmark_case_reviews) <> 0
    OR jsonb_typeof(NEW.recording_verification) IS DISTINCT FROM 'object'
  THEN RAISE EXCEPTION 'Service Readiness review must be a case-free review by the assigned TD with matching rubric lineage'; END IF;

  IF coalesce(NEW.recording_verification->>'flaggedCutOrManipulation','false') <> 'false'
     AND NEW.outcome IS DISTINCT FROM 'integrity_review'
  THEN RAISE EXCEPTION 'Suspected recording manipulation requires integrity review'; END IF;

  IF NEW.outcome='approved' THEN
    IF NEW.criterion_judgments IS NULL
      OR jsonb_typeof(NEW.criterion_judgments) IS DISTINCT FROM 'array'
      OR jsonb_array_length(NEW.criterion_judgments)=0
    THEN RAISE EXCEPTION 'Approval requires every frozen rubric criterion to be judged'; END IF;

    IF stored_evidence.recording_retention_days IS DISTINCT FROM 90
      OR stored_evidence.recording_link_expires_at IS NULL
      OR stored_evidence.recording_link_expires_at IS DISTINCT FROM stored_evidence.submitted_at + interval '90 days'
      OR stored_evidence.recording_link_expires_at <= statement_timestamp()
      OR stored_evidence.recording_link_present IS DISTINCT FROM true
      OR NEW.outcome_rule_version IS NULL
      OR coalesce(NEW.clear_count,0) <> jsonb_array_length(NEW.criterion_judgments)
      OR coalesce(NEW.partial_count,0) <> 0
      OR coalesce(NEW.fail_count,0) <> 0
      OR coalesce(NEW.critical_fail_count,0) <> 0
    THEN RAISE EXCEPTION 'Approval requires a live 90-day private link, complete clear rubric, and no failed or partial criteria'; END IF;

    IF jsonb_typeof(NEW.recording_verification) IS DISTINCT FROM 'object'
      OR coalesce(NEW.recording_verification->>'observedDurationSeconds','') !~ '^[0-9]+
    observed_seconds := (NEW.recording_verification->>'observedDurationSeconds')::integer;
    IF observed_seconds <= 0 OR abs(observed_seconds-stored_evidence.recording_duration_seconds)>10
    THEN RAISE EXCEPTION 'TD-observed duration must match the original recording'; END IF;

    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(NEW.criterion_judgments) item
       WHERE item->>'judgment' IS DISTINCT FROM 'clear'
    ) THEN RAISE EXCEPTION 'Approval requires every frozen rubric criterion to be Clear'; END IF;

    IF NEW.recording_verification->>'recordingContinuous' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'recordingBeginsBeforeWalkthrough' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'requiredDemonstrationSegmentsVisible' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'environmentAndToolsVisible' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'specialistScreenFaceVoiceObservable' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'recordingConsentVerified' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'recordingAccessRestricted' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'recordingRetentionConfirmed' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'noRealStudentDataOrBystanders' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'flaggedCutOrManipulation' IS DISTINCT FROM 'false'
      OR NEW.recording_verification->>'flaggedTechnicalInterruption' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'An incomplete, interrupted, or privacy-inadequate recording cannot be approved'; END IF;
  END IF;
  RETURN NEW;
END;
$service_readiness_review$;
REVOKE ALL ON FUNCTION private.validate_service_readiness_practical_review() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_service_readiness_practical_review ON public.specialist_capability_practical_reviews;
CREATE TRIGGER trg_service_readiness_practical_review
  BEFORE INSERT ON public.specialist_capability_practical_reviews
  FOR EACH ROW EXECUTE FUNCTION private.validate_service_readiness_practical_review();

CREATE OR REPLACE FUNCTION private.guard_practical_submission_immutable_or_expired_link_retirement()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $practical_retention_guard$
BEGIN
  IF TG_OP='UPDATE'
     AND current_setting('response_integrity.practical_media_retention', true)='true'
     AND OLD.artifact_url IS NOT NULL
     AND NEW.artifact_url IS NULL
     AND OLD.recording_link_expires_at <= statement_timestamp()
     AND NEW.recording_link_retired_at IS NOT NULL
     AND (to_jsonb(NEW)-'artifact_url'-'recording_link_retired_at')
       = (to_jsonb(OLD)-'artifact_url'-'recording_link_retired_at')
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Practical evidence is immutable; only the protected 90-day link-retention job may retire an expired link';
END;
$practical_retention_guard$;
REVOKE ALL ON FUNCTION private.guard_practical_submission_immutable_or_expired_link_retirement() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_practical_submission_immutable ON public.specialist_capability_practical_evidence;
CREATE TRIGGER trg_practical_submission_immutable
  BEFORE UPDATE OR DELETE ON public.specialist_capability_practical_evidence
  FOR EACH ROW EXECUTE FUNCTION private.guard_practical_submission_immutable_or_expired_link_retirement();

CREATE OR REPLACE FUNCTION private.retire_expired_practical_recording_links()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $practical_retention_job$
DECLARE retired_count integer;
BEGIN
  PERFORM set_config('response_integrity.practical_media_retention','true',true);
  UPDATE public.specialist_capability_practical_evidence
     SET artifact_url=NULL,recording_link_retired_at=statement_timestamp()
   WHERE artifact_url IS NOT NULL
     AND recording_link_expires_at <= statement_timestamp();
  GET DIAGNOSTICS retired_count = ROW_COUNT;
  RETURN retired_count;
END;
$practical_retention_job$;
REVOKE ALL ON FUNCTION private.retire_expired_practical_recording_links() FROM PUBLIC,anon,authenticated,service_role;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
DO $practical_retention_schedule$
DECLARE existing_job_id bigint;
BEGIN
  IF to_regclass('cron.job') IS NULL
    OR to_regprocedure('cron.schedule(text,text,text)') IS NULL
  THEN RAISE EXCEPTION 'pg_cron is unavailable; refusing to release 90-day Practical link retention without scheduled deletion'; END IF;
  FOR existing_job_id IN
    SELECT jobid FROM cron.job WHERE jobname='ri-practical-recording-link-retention-90d'
  LOOP
    PERFORM cron.unschedule(existing_job_id);
  END LOOP;
  PERFORM cron.schedule(
    'ri-practical-recording-link-retention-90d',
    '0 3 * * *',
    'SELECT private.retire_expired_practical_recording_links()'
  );
END;
$practical_retention_schedule$;

    THEN RAISE EXCEPTION 'TD must verify the numerical duration of the original recording'; END IF;
    observed_seconds := (NEW.recording_verification->>'observedDurationSeconds')::integer;
    IF observed_seconds <= 0 OR abs(observed_seconds-stored_evidence.recording_duration_seconds)>10
    THEN RAISE EXCEPTION 'TD-observed duration must match the original recording'; END IF;

    IF NEW.criterion_judgments IS NULL
      OR jsonb_typeof(NEW.criterion_judgments) IS DISTINCT FROM 'array'
      OR jsonb_array_length(NEW.criterion_judgments)=0
    THEN RAISE EXCEPTION 'Approval requires every frozen rubric criterion to be judged'; END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(NEW.criterion_judgments) item
       WHERE item->>'judgment' IS DISTINCT FROM 'clear'
    ) THEN RAISE EXCEPTION 'Approval requires every frozen rubric criterion to be Clear'; END IF;

    IF NEW.recording_verification->>'recordingContinuous' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'recordingBeginsBeforeWalkthrough' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'requiredDemonstrationSegmentsVisible' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'environmentAndToolsVisible' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'specialistScreenFaceVoiceObservable' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'recordingConsentVerified' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'recordingAccessRestricted' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'recordingRetentionConfirmed' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'noRealStudentDataOrBystanders' IS DISTINCT FROM 'true'
      OR NEW.recording_verification->>'flaggedCutOrManipulation' IS DISTINCT FROM 'false'
      OR NEW.recording_verification->>'flaggedTechnicalInterruption' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'An incomplete, interrupted, or privacy-inadequate recording cannot be approved'; END IF;
  END IF;
  RETURN NEW;
END;
$service_readiness_review$;
REVOKE ALL ON FUNCTION private.validate_service_readiness_practical_review() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_service_readiness_practical_review ON public.specialist_capability_practical_reviews;
CREATE TRIGGER trg_service_readiness_practical_review
  BEFORE INSERT ON public.specialist_capability_practical_reviews
  FOR EACH ROW EXECUTE FUNCTION private.validate_service_readiness_practical_review();

CREATE OR REPLACE FUNCTION private.guard_practical_submission_immutable_or_expired_link_retirement()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $practical_retention_guard$
BEGIN
  IF TG_OP='UPDATE'
     AND current_setting('response_integrity.practical_media_retention', true)='true'
     AND OLD.artifact_url IS NOT NULL
     AND NEW.artifact_url IS NULL
     AND OLD.recording_link_expires_at <= statement_timestamp()
     AND NEW.recording_link_retired_at IS NOT NULL
     AND (to_jsonb(NEW)-'artifact_url'-'recording_link_retired_at')
       = (to_jsonb(OLD)-'artifact_url'-'recording_link_retired_at')
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Practical evidence is immutable; only the protected 90-day link-retention job may retire an expired link';
END;
$practical_retention_guard$;
REVOKE ALL ON FUNCTION private.guard_practical_submission_immutable_or_expired_link_retirement() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_practical_submission_immutable ON public.specialist_capability_practical_evidence;
CREATE TRIGGER trg_practical_submission_immutable
  BEFORE UPDATE OR DELETE ON public.specialist_capability_practical_evidence
  FOR EACH ROW EXECUTE FUNCTION private.guard_practical_submission_immutable_or_expired_link_retirement();

CREATE OR REPLACE FUNCTION private.retire_expired_practical_recording_links()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $practical_retention_job$
DECLARE retired_count integer;
BEGIN
  PERFORM set_config('response_integrity.practical_media_retention','true',true);
  UPDATE public.specialist_capability_practical_evidence
     SET artifact_url=NULL,recording_link_retired_at=statement_timestamp()
   WHERE artifact_url IS NOT NULL
     AND recording_link_expires_at <= statement_timestamp();
  GET DIAGNOSTICS retired_count = ROW_COUNT;
  RETURN retired_count;
END;
$practical_retention_job$;
REVOKE ALL ON FUNCTION private.retire_expired_practical_recording_links() FROM PUBLIC,anon,authenticated,service_role;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
DO $practical_retention_schedule$
DECLARE existing_job_id bigint;
BEGIN
  IF to_regclass('cron.job') IS NULL
    OR to_regprocedure('cron.schedule(text,text,text)') IS NULL
  THEN RAISE EXCEPTION 'pg_cron is unavailable; refusing to release 90-day Practical link retention without scheduled deletion'; END IF;
  FOR existing_job_id IN
    SELECT jobid FROM cron.job WHERE jobname='ri-practical-recording-link-retention-90d'
  LOOP
    PERFORM cron.unschedule(existing_job_id);
  END LOOP;
  PERFORM cron.schedule(
    'ri-practical-recording-link-retention-90d',
    '0 3 * * *',
    'SELECT private.retire_expired_practical_recording_links()'
  );
END;
$practical_retention_schedule$;

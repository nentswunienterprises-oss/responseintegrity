-- Replace the three case-driven Practical exams with one integrated,
-- versioned Service Readiness walkthrough. Legacy evidence and bank records
-- remain immutable and reviewable; they are not reissued or rewritten.

ALTER TABLE public.specialist_capability_practical_evidence
  DROP CONSTRAINT IF EXISTS specialist_capability_practical_evidence_proof_key_check;
ALTER TABLE public.specialist_capability_practical_evidence
  ADD CONSTRAINT specialist_capability_practical_evidence_proof_key_check
  CHECK (proof_key IN ('service_readiness', 'prepare', 'execute', 'evidence'));

ALTER TABLE public.specialist_capability_practical_evidence
  ADD COLUMN IF NOT EXISTS recording_started_before_walkthrough_attested boolean;

CREATE OR REPLACE FUNCTION private.validate_practical_benchmark_submission()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE required_video boolean;
BEGIN
  IF NEW.proof_key = 'service_readiness' THEN
    IF NEW.proof_version <> 1
      OR NEW.artifact_type <> 'screen_video'
      OR NEW.artifact_url IS NULL
      OR NEW.no_real_student_data_confirmed IS DISTINCT FROM true
      OR NEW.recording_duration_seconds IS NULL
      OR NEW.recording_duration_seconds <= 0
      OR NEW.recording_started_before_walkthrough_attested IS DISTINCT FROM true
      OR NEW.continuous_unedited_attested IS DISTINCT FROM true
      OR NEW.setup_tools_demonstrated_attested IS DISTINCT FROM true
      OR NEW.recording_retention_days IS DISTINCT FROM 90
      OR NEW.recording_link_expires_at IS DISTINCT FROM NEW.submitted_at + interval '90 days'
      OR NEW.benchmark_run_id IS NOT NULL
      OR NEW.execute_challenge_id IS NOT NULL
    THEN RAISE EXCEPTION 'Service Readiness requires one continuous recorded walkthrough with no legacy case-run links'; END IF;
    RETURN NEW;
  END IF;

  required_video := (NEW.proof_key IN ('prepare','evidence') AND NEW.proof_version>=2)
    OR (NEW.proof_key='execute' AND NEW.proof_version>=3);
  IF NOT required_video THEN RETURN NEW; END IF;
  IF NEW.benchmark_run_id IS NULL
    OR NEW.recording_duration_seconds IS NULL
    OR NEW.recording_duration_seconds <= 0
    OR NEW.recording_started_before_reveal_attested IS DISTINCT FROM true
    OR NEW.continuous_unedited_attested IS DISTINCT FROM true
    OR NEW.setup_tools_demonstrated_attested IS DISTINCT FROM true
    OR NOT EXISTS (
      SELECT 1 FROM public.specialist_practical_benchmark_runs r
      WHERE r.id=NEW.benchmark_run_id
        AND r.tutor_assignment_id=NEW.tutor_assignment_id
        AND r.tutor_id=NEW.tutor_id
        AND r.proof_key=NEW.proof_key
        AND r.proof_version=NEW.proof_version
        AND r.attempt_number=NEW.attempt_number
        AND r.bank_version=2
        AND r.status='complete'
        AND r.active_case_index=4
        AND (SELECT count(*) FROM public.specialist_practical_benchmark_case_reveals e
             WHERE e.run_id=r.id AND e.case_version=r.bank_version)=3)
  THEN RAISE EXCEPTION 'Submission requires three executed benchmark cases and a complete continuous recording'; END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.validate_practical_benchmark_submission() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.validate_practical_benchmark_review()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  proof varchar;
  version integer;
  linked_benchmark_run_id varchar;
  linked_execute_challenge_id varchar;
  no_real_student_data boolean;
  recording_retention_days smallint;
  recording_link_expires_at timestamptz;
  recording_link_present boolean;
  declared_seconds integer;
  observed_seconds integer;
  first_flag boolean;
  assigned_td_id varchar;
BEGIN
  SELECT e.proof_key,e.proof_version,e.benchmark_run_id,e.execute_challenge_id,
         e.recording_duration_seconds,e.no_real_student_data_confirmed,
         e.recording_retention_days,e.recording_link_expires_at,e.artifact_url IS NOT NULL
  INTO proof,version,linked_benchmark_run_id,linked_execute_challenge_id,
       declared_seconds,no_real_student_data,recording_retention_days,
       recording_link_expires_at,recording_link_present
  FROM public.specialist_capability_practical_evidence e WHERE e.id=NEW.evidence_id;
  SELECT p.td_id INTO assigned_td_id
  FROM public.specialist_capability_practical_evidence e
  JOIN public.tutor_assignments ta ON ta.id=e.tutor_assignment_id AND ta.tutor_id=e.tutor_id
  JOIN public.pods p ON p.id=ta.pod_id
  WHERE e.id=NEW.evidence_id;
  IF NEW.reviewer_role IS DISTINCT FROM 'td'
     OR assigned_td_id IS NULL
     OR NEW.reviewer_id IS DISTINCT FROM assigned_td_id
  THEN RAISE EXCEPTION 'Practical review must be recorded by the assigned TD'; END IF;

  IF proof = 'service_readiness' THEN
    IF version <> 1
      OR linked_benchmark_run_id IS NOT NULL
      OR linked_execute_challenge_id IS NOT NULL
      OR no_real_student_data IS DISTINCT FROM true
      OR jsonb_typeof(NEW.benchmark_case_reviews) IS DISTINCT FROM 'array'
      OR coalesce(jsonb_array_length(NEW.benchmark_case_reviews),-1) <> 0
    THEN RAISE EXCEPTION 'Service Readiness reviews must not cite legacy case-bank runs'; END IF;
    first_flag := coalesce((NEW.recording_verification->>'flaggedCutOrManipulation')::boolean,false);
    IF first_flag AND NEW.outcome<>'integrity_review'
      THEN RAISE EXCEPTION 'Suspected recording manipulation requires integrity review'; END IF;
    IF NEW.outcome='approved' THEN
      IF recording_retention_days IS DISTINCT FROM 90
        OR recording_link_expires_at IS NULL
        OR recording_link_expires_at <= statement_timestamp()
        OR recording_link_present IS DISTINCT FROM true
        THEN RAISE EXCEPTION 'The 90-day original recording link must remain available for TD verification'; END IF;
      IF coalesce(NEW.recording_verification->>'observedDurationSeconds','') !~ '^[0-9]+$'
        THEN RAISE EXCEPTION 'TD must verify numerical full-video duration'; END IF;
      observed_seconds:=(NEW.recording_verification->>'observedDurationSeconds')::integer;
      IF observed_seconds <= 0 OR abs(observed_seconds-declared_seconds)>10
        THEN RAISE EXCEPTION 'TD-observed duration must agree with the complete original recording'; END IF;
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
      THEN RAISE EXCEPTION 'An incomplete, interrupted or privacy-inadequate Service Readiness recording cannot be approved'; END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NOT ((proof IN ('prepare','evidence') AND version>=2)
       OR (proof='execute' AND version>=3)) THEN RETURN NEW; END IF;

  IF jsonb_typeof(NEW.benchmark_case_reviews) <> 'array'
     OR jsonb_array_length(NEW.benchmark_case_reviews) <> 3
     OR (SELECT count(DISTINCT c->>'caseKey')
           FROM jsonb_array_elements(NEW.benchmark_case_reviews) c) <> 3
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(NEW.benchmark_case_reviews) c
       WHERE (c->>'judgment') NOT IN ('clear','partial','fail')
          OR length(trim(coalesce(c->>'observedEvidence',''))) < 30
          OR NOT EXISTS (
            SELECT 1 FROM public.specialist_practical_benchmark_case_reveals e
            WHERE e.run_id=linked_benchmark_run_id AND e.case_key=c->>'caseKey'))
  THEN RAISE EXCEPTION 'TD must record observed video conduct for all three exact benchmark cases'; END IF;

  first_flag := coalesce((NEW.recording_verification->>'flaggedCutOrManipulation')::boolean,false);
  IF first_flag AND NEW.outcome<>'integrity_review'
    THEN RAISE EXCEPTION 'Suspected recording manipulation requires integrity review'; END IF;
  IF NEW.outcome='approved' THEN
    IF coalesce(NEW.recording_verification->>'observedDurationSeconds','') !~ '^[0-9]+$'
      THEN RAISE EXCEPTION 'TD must verify numerical full-video duration'; END IF;
    observed_seconds:=(NEW.recording_verification->>'observedDurationSeconds')::integer;
    IF observed_seconds <= 0 OR abs(observed_seconds-declared_seconds)>10
      THEN RAISE EXCEPTION 'TD-observed duration must be positive and agree with the full original recording'; END IF;
  END IF;
  IF NEW.outcome='approved' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.benchmark_case_reviews) c
    WHERE c->>'videoTraceMatched' IS DISTINCT FROM 'true'
  ) THEN RAISE EXCEPTION 'TD must match each case to the original video'; END IF;
  IF NEW.outcome='approved' AND EXISTS (
    SELECT 1 FROM public.specialist_practical_case_actions a
    WHERE a.run_id=linked_benchmark_run_id
      AND jsonb_typeof(a.risk_flags)='array'
      AND jsonb_array_length(a.risk_flags)>0
  ) THEN RAISE EXCEPTION 'Practicals approval cannot override saved operating contradictions'; END IF;
  IF NEW.outcome='approved' AND (
       (SELECT count(*) FROM jsonb_array_elements(NEW.benchmark_case_reviews) c
         WHERE c->>'judgment' <> 'clear')>0
       OR NEW.recording_verification->>'recordingContinuous' IS DISTINCT FROM 'true'
       OR NEW.recording_verification->>'recordingBeginsBeforeReveal' IS DISTINCT FROM 'true'
       OR NEW.recording_verification->>'allThreeCasesVisible' IS DISTINCT FROM 'true'
       OR NEW.recording_verification->>'environmentAndToolsVisible' IS DISTINCT FROM 'true'
       OR NEW.recording_verification->>'specialistScreenFaceVoiceObservable' IS DISTINCT FROM 'true'
       OR NEW.recording_verification->>'recordingConsentVerified' IS DISTINCT FROM 'true'
       OR NEW.recording_verification->>'recordingAccessRestricted' IS DISTINCT FROM 'true'
       OR NEW.recording_verification->>'noRealStudentDataOrBystanders' IS DISTINCT FROM 'true'
       OR NEW.recording_verification->>'flaggedCutOrManipulation' IS DISTINCT FROM 'false'
       OR NEW.recording_verification->>'flaggedTechnicalInterruption' IS DISTINCT FROM 'false')
    THEN RAISE EXCEPTION 'An incomplete or interrupted benchmark recording cannot be approved'; END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.validate_practical_benchmark_review() FROM PUBLIC,anon,authenticated;

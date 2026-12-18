SET LOCAL lock_timeout = '5s';

CREATE TABLE private.specialist_sandbox_rep_prescriptions (
  form_id text PRIMARY KEY,
  trajectory_id varchar NOT NULL REFERENCES public.specialist_sandbox_trajectories(id) ON DELETE CASCADE,
  scheduled_session_id text NOT NULL,
  topic_key text NOT NULL,
  session_number integer NOT NULL,
  event_sequence integer NOT NULL,
  binding_fingerprint text NOT NULL,
  outcome_ref text NOT NULL,
  outcome_fingerprint text NOT NULL,
  submission_fingerprint text,
  receipt jsonb,
  CHECK ((submission_fingerprint IS NULL) = (receipt IS NULL)),
  UNIQUE (trajectory_id, binding_fingerprint)
);

CREATE INDEX sandbox_rep_prescriptions_session
  ON private.specialist_sandbox_rep_prescriptions (trajectory_id, session_number, event_sequence)
  WHERE receipt IS NOT NULL;

ALTER TABLE private.specialist_sandbox_rep_prescriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.specialist_sandbox_rep_prescriptions FROM PUBLIC, anon, authenticated;

-- Historical evidence is left intact. New events bind to the exact reviewed form.
ALTER TABLE private.specialist_sandbox_rep_event_truth
  ADD COLUMN prescription_form_id text;

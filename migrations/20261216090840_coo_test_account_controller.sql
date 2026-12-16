-- Server-only audit and synthetic prerequisite baselines. No client grants.
CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE private.test_account_fixtures (
  id uuid PRIMARY KEY,
  preset_version integer NOT NULL DEFAULT 1 CHECK (preset_version=1),
  created_by_user_id varchar NOT NULL REFERENCES public.users(id),
  role text NOT NULL CHECK (role IN ('tutor','parent')),
  state text NOT NULL,
  label text NOT NULL,
  email text NOT NULL UNIQUE CHECK (email ~ '^test-[a-z0-9-]+@proof[.]responseintegrity[.]co[.]za$'),
  user_id varchar UNIQUE,
  assignment_id varchar,
  status text NOT NULL CHECK (status IN ('provisioning','ready','failed')),
  baseline jsonb NOT NULL DEFAULT '{}'::jsonb,
  failure_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.test_account_fixtures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.test_account_fixtures FROM PUBLIC, anon, authenticated;
CREATE INDEX test_account_fixtures_created ON private.test_account_fixtures(created_at DESC);

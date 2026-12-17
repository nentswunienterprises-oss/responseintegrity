-- Allow COO-created Proof fixtures to use any valid sign-in email.
-- Keep fixture addresses normalized and unique; the API performs email validation.
ALTER TABLE private.test_account_fixtures
  DROP CONSTRAINT test_account_fixtures_email_check;

ALTER TABLE private.test_account_fixtures
  ADD CONSTRAINT test_account_fixtures_email_check
  CHECK (
    email = lower(btrim(email))
    AND email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  );

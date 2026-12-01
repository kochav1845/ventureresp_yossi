/*
  # Backfill NULL auth token columns to '' (incident #17850)

  What broke: POST /auth/v1/admin/generate_link returned 500 for one specific
  user. GoTrue loads that user's auth.users row into a Go struct whose token
  fields are plain (non-nullable) strings, so a legacy row with
  confirmation_token = NULL makes the row scan fail with
    sql: Scan error on column index 3, name "confirmation_token":
    converting NULL to string is unsupported
  which GoTrue surfaces as a 500. The brand-new Edit-User-Profile E2E test signs
  in as users via generate_link + verify, so it tripped the bad account; the 500
  then cascaded into the following verify (400) / admin_update_user_profile
  (401/400) / user_profiles (404) calls. 6 of 8 generate_link calls that hour
  succeeded -- only the account(s) holding a NULL token column fail. This is
  legacy auth data, not an application-code or request bug.

  What changes: every auth.users token column that GoTrue expects to be a
  non-null string is set to '' wherever it is currently NULL. GoTrue itself
  declares these columns NOT NULL DEFAULT '' on new installs, so '' is exactly
  the value it expects and is semantically identical to "no pending token". Rows
  that already hold '' or a real token are left alone (WHERE ... IS NULL), so the
  migration is idempotent and safe to re-run. Only columns that actually exist in
  this project's GoTrue schema are touched, so it cannot fail on a column a
  different GoTrue version happens to lack.

  What a user sees: nothing changes in the app UI. generate_link (used by admin
  flows, the E2E test, magic-link and password-reset) stops returning 500 for the
  affected account(s).

  NOT this incident: the "operator does not exist: uuid ~~ unknown" db error that
  appears in the same failing test sequence is a separate bug (ilike against a
  uuid column, incident #17855) and is intentionally left untouched here.

  Pre-check (read-only, run first to see who/how many are affected):
    SELECT count(*) FROM auth.users
    WHERE confirmation_token IS NULL OR recovery_token IS NULL
       OR email_change IS NULL OR email_change_token_new IS NULL
       OR email_change_token_current IS NULL OR phone_change IS NULL
       OR phone_change_token IS NULL OR reauthentication_token IS NULL;
*/

DO $$
DECLARE
  -- The auth.users columns GoTrue scans into non-nullable Go strings. A NULL in
  -- any of these on a legacy row makes every GoTrue lookup of that user
  -- (generate_link, verify, recover, ...) 500. Keep this list to GoTrue's own
  -- token/string columns only -- do not add unrelated columns here.
  v_cols text[] := ARRAY[
    'confirmation_token',
    'recovery_token',
    'email_change',
    'email_change_token_new',
    'email_change_token_current',
    'phone_change',
    'phone_change_token',
    'reauthentication_token'
  ];
  v_col   text;
  v_fixed bigint;
  v_total bigint := 0;
BEGIN
  FOREACH v_col IN ARRAY v_cols LOOP
    -- Skip any column this GoTrue version does not have, so the migration can
    -- never error on a schema mismatch.
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'auth'
        AND table_name   = 'users'
        AND column_name  = v_col
    ) THEN
      EXECUTE format('UPDATE auth.users SET %I = %L WHERE %I IS NULL', v_col, '', v_col);
      GET DIAGNOSTICS v_fixed = ROW_COUNT;
      v_total := v_total + v_fixed;
      IF v_fixed > 0 THEN
        RAISE NOTICE 'auth.users.%: backfilled % NULL value(s) to empty string', v_col, v_fixed;
      END IF;
    END IF;
  END LOOP;

  RAISE NOTICE 'incident #17850: backfilled % NULL auth token value(s) total', v_total;
END $$;

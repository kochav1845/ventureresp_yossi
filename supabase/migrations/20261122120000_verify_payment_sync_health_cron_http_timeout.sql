/*
  # verify-payment-sync-health cron: give pg_net a timeout long enough to wait
    for the response

  Incident #354 (2026-11-22 06:03 UTC, also 2026-10-25 / 10-28 / 10-29):
      verify-payment-sync-health: Http: connection closed before message completed

  trigger_verify_payment_sync_health() (from
  20260601164246_fix_payment_sync_health_cron_use_credentials_table.sql) fires
  the verify-payment-sync-health edge function with net.http_post but passes no
  timeout_milliseconds, so pg_net falls back to its short default (~5 s) and
  closes the connection almost immediately. The edge function does not know the
  caller left and keeps working: it loops serially over up to 100 recent
  payments, doing one external Acumatica GET per payment (plus a re-login round
  trip on a cache-miss / 401 night). When the loop finally finishes and the
  function calls respondWith, the socket pg_net opened is long gone -- which is
  the "connection closed before message completed" error. The work itself
  completes (the health result is still written to sync_change_logs) -- no data
  is lost, 0 client IPs are involved (internal cron only) -- but every long run
  is recorded as an error.

  This is the SAME root cause and SAME fix as incident #5220
  (20261106120000_reconcile_cron_http_timeout.sql) and the reminder-email cron
  (20261023120000_reminder_cron_key_from_vault.sql). Incident #5220 added
  timeout_milliseconds to the two reconcile cron wrappers but left this third
  cron wrapper -- which has the identical missing-timeout defect -- untouched,
  so the same error re-surfaced here under its own slug.

  Fix: pass timeout_milliseconds so pg_net waits for the real response. 300000 ms
  (5 min) sits well above the observed run time of a full 100-payment loop and
  well under the daily (24 h) cron interval, so a run can never close early and
  runs can never pile up -- the same value the reconcile and reminder crons use.

  Only net.http_post gains the timeout argument. Everything else -- the
  credentials lookup, the URL/key/body (sampleSize 100), the cron schedule
  (job 'verify-payment-sync-health', '0 6 * * *', which already calls this
  function by name and so is untouched), SECURITY DEFINER, the existing EXECUTE
  grants and the search_path = public, extensions hardening (20260716030000) --
  is preserved unchanged. The search_path is re-stated in the body because
  CREATE OR REPLACE would otherwise drop the setting the later ALTER FUNCTION
  added. CREATE OR REPLACE keeps the existing ACL; the grants below restate the
  live state measured before deploy ({authenticated, service_role} have EXECUTE;
  PUBLIC and anon do not) so this migration makes NO permission change.
*/

CREATE OR REPLACE FUNCTION public.trigger_verify_payment_sync_health()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $func$
DECLARE
  v_supabase_url text;
  v_anon_key text;
BEGIN
  SELECT supabase_url, supabase_anon_key
  INTO v_supabase_url, v_anon_key
  FROM acumatica_sync_credentials
  WHERE is_active = true
    AND supabase_url IS NOT NULL
    AND supabase_anon_key IS NOT NULL
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_supabase_url IS NULL OR v_anon_key IS NULL THEN
    RAISE NOTICE 'No credentials found for verify-payment-sync-health';
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_supabase_url || '/functions/v1/verify-payment-sync-health',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_anon_key,
      'apikey', v_anon_key
    ),
    body := jsonb_build_object('sampleSize', 100),
    timeout_milliseconds := 300000
  );
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'Verify payment sync health failed: %', SQLERRM;
END;
$func$;

-- Preserve the EXACT live EXECUTE grants (measured before deploy:
-- {authenticated, service_role}; PUBLIC and anon already revoked). CREATE OR
-- REPLACE keeps the existing ACL; these are restated only to be explicit and
-- idempotent, so this migration changes no permissions.
REVOKE ALL ON FUNCTION public.trigger_verify_payment_sync_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trigger_verify_payment_sync_health() TO authenticated, service_role;

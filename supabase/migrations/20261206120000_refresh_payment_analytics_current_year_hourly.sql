/*
  # Incident #19076 — refresh_payment_analytics() hit statement_timeout

  2026-12-06 11:00 UTC the hourly cron failed with
    "canceling statement due to statement timeout"
    CONTEXT: PL/pgSQL function refresh_payment_analytics() line ~65 at assignment
  (the v_failures assignment inside the inner call's exception handler). The
  10-min SET statement_timeout from 20261022170000 fired mid-loop: once the
  budget was exhausted, the query_canceled error was caught by the inner
  WHEN OTHERS, and the first statement it tried to run (v_failures := ...) was
  cancelled again and propagated out. Succeeded at 10:00, first failure at 11:00.

  Root cause is our own work per hour, not the edge function alone. For every
  organization the loop made a 'yearly' call that re-fetched the FULL five-year
  payment history from scratch (calculate-payment-analytics, the periodType
  'yearly' branch sets queryStartDate = currentYear-5). That fetch is served by
  get_payments_for_analytics paginated 1000 rows at a time, serially, so it gets
  steadily slower as acumatica_payments grows. With daily + monthly + a 5-year
  yearly call for each of the orgs, and http_set_curlopt timeout 180s per call,
  the cumulative time crossed 10 minutes.

  It is wasteful too: historical yearly totals (2021..last year) almost never
  change, yet they were recomputed every single hour.

  ## Fix
  Hourly, the 'yearly' refresh now recomputes only the CURRENT year, by passing
  an explicit startDate/endDate for Jan 1 .. Dec 31 of the current year.
  calculate-payment-analytics already honours startDate/endDate as its
  top-priority branch (ahead of the daily/monthly/5-year defaults), and
  get_payments_for_analytics filters on the same effective_date the edge
  function groups by, so the current-year range yields exactly the current
  year's yearly row — no edge-function change is needed.

  To keep prior years correct when a past payment is retroactively voided or
  back-dated, the full set of years (current_year-5 .. current_year) is still
  rebuilt once a day, at 03:00 UTC (a low-traffic slot), but as one small
  single-year call per year instead of one five-year call. No individual call
  ever fetches more than a single year, so no call approaches the per-call or
  overall timeout.

  Net effect: 23 of every 24 runs do one small current-year yearly call per org
  (was one growing five-year call); the daily rebuild spreads the same span
  across small isolated calls. Everything else — credentials, per-call
  isolation, status checking, cron_job_logs row, re-raise — is unchanged from
  20261022170000.
*/

CREATE OR REPLACE FUNCTION public.refresh_payment_analytics()
RETURNS void
LANGUAGE plpgsql
-- Safety net; the per-hour work now stays far below this.
SET statement_timeout TO '10min'
AS $function$
DECLARE
  v_supabase_url text;
  v_supabase_key text;
  current_year int;
  current_month int;
  current_hour int;
  v_rebuild_history boolean;
  org record;
  start_time timestamptz := clock_timestamp();
  v_status int;
  v_calls int := 0;
  v_failures int := 0;
  v_jobs jsonb[];
  v_job jsonb;
  v_year int;
  v_year_from int;
BEGIN
  -- vault.decrypted_secrets is empty on this project; this is where the other
  -- cron wrappers get their credentials.
  SELECT c.supabase_url, c.supabase_service_role_key
    INTO v_supabase_url, v_supabase_key
  FROM acumatica_sync_credentials c
  WHERE c.is_active = true
    AND c.supabase_url IS NOT NULL
    AND c.supabase_service_role_key IS NOT NULL
  ORDER BY c.created_at DESC
  LIMIT 1;

  IF v_supabase_url IS NULL OR v_supabase_key IS NULL THEN
    RAISE EXCEPTION 'refresh_payment_analytics: no active Supabase credentials in acumatica_sync_credentials';
  END IF;

  -- The http extension defaults to a 5 second timeout, which
  -- calculate-payment-analytics exceeds; without this every call fails with
  -- "Operation timed out after 5002 milliseconds".
  PERFORM http_set_curlopt('CURLOPT_TIMEOUT', '180');

  current_year  := EXTRACT(YEAR  FROM CURRENT_DATE);
  current_month := EXTRACT(MONTH FROM CURRENT_DATE);
  -- pg_cron runs in UTC; rebuild the full year history once a day at 03:00 UTC.
  current_hour  := EXTRACT(HOUR FROM (now() AT TIME ZONE 'UTC'))::int;
  v_rebuild_history := (current_hour = 3);

  FOR org IN SELECT id FROM organizations LOOP
    -- Current-period work: current month (daily) and current year (monthly).
    v_jobs := ARRAY[
      json_build_object('periodType','daily','year',current_year,'month',current_month,'organizationId',org.id)::jsonb,
      json_build_object('periodType','monthly','year',current_year,'organizationId',org.id)::jsonb
    ];

    -- Yearly: current year every hour; the prior five years only during the
    -- 03:00 UTC rebuild. Each year is its own single-year call (startDate/endDate),
    -- so no call re-fetches five years at once the way the old code did.
    v_year_from := CASE WHEN v_rebuild_history THEN current_year - 5 ELSE current_year END;
    FOR v_year IN v_year_from..current_year LOOP
      v_jobs := v_jobs || json_build_object(
        'periodType','yearly',
        'startDate', v_year::text || '-01-01',
        'endDate',   v_year::text || '-12-31',
        'organizationId', org.id
      )::jsonb;
    END LOOP;

    -- The status was previously PERFORMed and discarded, so an edge function
    -- returning 500 looked identical to success. Each call is isolated so one
    -- slow or failing organization/period does not cost the others their refresh.
    FOREACH v_job IN ARRAY v_jobs LOOP
      v_calls := v_calls + 1;
      BEGIN
        SELECT status INTO v_status FROM http((
          'POST',
          v_supabase_url || '/functions/v1/calculate-payment-analytics',
          ARRAY[http_header('Authorization', 'Bearer ' || v_supabase_key),
                http_header('Content-Type', 'application/json')],
          'application/json',
          v_job::text
        )::http_request);

        IF v_status IS NULL OR v_status >= 300 THEN
          v_failures := v_failures + 1;
          RAISE WARNING 'calculate-payment-analytics % for org % returned %', v_job->>'periodType', org.id, v_status;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_failures := v_failures + 1;
        RAISE WARNING 'calculate-payment-analytics % for org % raised: %', v_job->>'periodType', org.id, SQLERRM;
      END;
    END LOOP;
  END LOOP;

  INSERT INTO cron_job_logs(job_name, status, response_data, execution_time_ms)
  VALUES ('refresh-payment-analytics-hourly',
          -- 'success', not 'completed': cron_job_logs_status_check allows only
          -- success/failed/error.
          CASE WHEN v_failures = 0 THEN 'success' ELSE 'error' END,
          json_build_object('orgs_refreshed', (SELECT count(*) FROM organizations),
                            'calls', v_calls, 'failures', v_failures,
                            'rebuilt_history', v_rebuild_history),
          EXTRACT(MILLISECOND FROM clock_timestamp() - start_time)::int);

  IF v_failures > 0 THEN
    RAISE EXCEPTION 'refresh_payment_analytics: % of % calls failed', v_failures, v_calls;
  END IF;

EXCEPTION WHEN OTHERS THEN
  INSERT INTO cron_job_logs(job_name, status, error_message, execution_time_ms)
  VALUES ('refresh-payment-analytics-hourly', 'error', SQLERRM,
          EXTRACT(MILLISECOND FROM clock_timestamp() - start_time)::int);
  -- Re-raised on purpose. Swallowing this is why 3,420 consecutive failures
  -- were recorded as successful cron runs for five months.
  RAISE;
END;
$function$;

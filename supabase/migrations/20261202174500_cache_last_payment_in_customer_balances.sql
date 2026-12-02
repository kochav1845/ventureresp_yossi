/*
  # Incident #18017 — move "Last Payment" into the customer-balances cache

  ## What was broken
  The Customers page (stardevar.dev) showed each customer's most recent payment
  by calling the ad-hoc RPC `get_last_payments_by_customer()` on every page load,
  paginated in 1000-row chunks (src/components/Customers.tsx, loadLastPayments).

  That function is a `DISTINCT ON (customer_id)` scan over the WHOLE
  acumatica_payments table with no supporting composite index, and PostgREST
  re-ran the full scan once per 1000-row page (no LIMIT/OFFSET push-down through a
  set-returning function). As payment volume grew the scan crossed the
  `authenticated` role's statement_timeout and started failing:
  on 2026-12-02 ~17:23 UTC, 6 of 12 calls returned 500 with the Postgres log
  "canceling statement due to statement timeout".

  The function is not defined in any migration (it was created ad-hoc in the DB),
  unlike every other customers-list stat, which is served from the
  cached_customer_stats / cached_customer_balances cache tables.

  ## The fix
  Compute each customer's last payment ONCE, inside the existing 5-minute cache
  refresh (`refresh_cached_customer_balances`, cron job `refresh-customer-stats`),
  and store it on `cached_customer_balances` — the table the Customers page
  already reads in full for every customer. The page then gets Last Payment for
  free, and the slow RPC leaves the request path entirely.

  The `last_payments` CTE below is the same proven expression already used by
  `get_ticket_customer_stats_bulk` (DISTINCT ON over Payment/Prepayment rows,
  effective date = COALESCE(doc_date, application_date)).

  A supporting partial index keeps that DISTINCT ON fast. This matters because the
  refresh runs as the cron's service_role, which has no statement_timeout override
  (the whole job already runs ~8-18 s), so the new aggregation must not be a seq
  scan + sort of the payments table.

  No production data changes. The ad-hoc get_last_payments_by_customer() function
  is intentionally left in place (now unreferenced by the app) to avoid any
  blast radius; it can be dropped later if desired.
*/

-- 1. Index to support DISTINCT ON (customer_id) ORDER BY effective-date DESC.
--    Partial on the two payment types the CTE reads, so it stays small.
--    Column directions/NULLS match the CTE's ORDER BY exactly so the planner can
--    satisfy the DISTINCT ON from the index instead of a seq scan + sort.
CREATE INDEX IF NOT EXISTS idx_payments_customer_effdate_desc
  ON acumatica_payments (customer_id, (COALESCE(doc_date, application_date)) DESC NULLS LAST)
  WHERE type IN ('Payment', 'Prepayment');

-- 2. New cache columns (nullable: a customer may have no payment on record).
ALTER TABLE cached_customer_balances
  ADD COLUMN IF NOT EXISTS last_payment_date date,
  ADD COLUMN IF NOT EXISTS last_payment_amount numeric;

-- 3. Rebuild the refresh to populate them. Body is the current live definition
--    (20261014200300: DELETE-not-TRUNCATE, advisory lock, org_id + source +
--    max_days_overdue_due) with the last_payments CTE and two columns added.
CREATE OR REPLACE FUNCTION public.refresh_cached_customer_balances()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
BEGIN
-- One refresh at a time (TRUNCATE used to serialise this implicitly).
PERFORM pg_advisory_xact_lock(hashtext('public.refresh_cached_customer_balances'));

-- DELETE, not TRUNCATE: readers keep seeing the previous rows until commit.
DELETE FROM cached_customer_balances WHERE true;

INSERT INTO cached_customer_balances (
customer_id, customer_name, email_address, is_active, responded_this_month,
postpone_until, postpone_reason, created_at, updated_at, red_threshold_days,
color_status, calculated_balance, calculated_balance_excl_cm, gross_balance,
credit_memo_balance, open_invoice_count, red_count, yellow_count, green_count,
max_days_overdue, max_days_overdue_due, exclude_from_payment_analytics, exclude_from_customer_analytics,
is_test_customer, cached_at, organization_id, source,
last_payment_date, last_payment_amount
)
WITH customer_balances AS (
SELECT
i.customer,
COALESCE(SUM(CASE WHEN i.type IN ('Invoice', 'Debit Memo') THEN i.balance ELSE 0 END), 0) as gross_bal,
COALESCE(SUM(CASE WHEN i.type IN ('Credit Memo', 'Credit WO') THEN i.balance ELSE 0 END), 0) as cm_bal,
COUNT(*) FILTER (WHERE i.type IN ('Invoice', 'Debit Memo')) as inv_count,
COUNT(*) FILTER (WHERE i.color_status = 'red' AND i.type IN ('Invoice', 'Debit Memo')) as red_cnt,
COUNT(*) FILTER (WHERE i.color_status IN ('yellow', 'orange') AND i.type IN ('Invoice', 'Debit Memo')) as yellow_cnt,
COUNT(*) FILTER (WHERE i.color_status = 'green' AND i.type IN ('Invoice', 'Debit Memo')) as green_cnt,
MAX(
CASE WHEN i.date IS NOT NULL AND i.balance > 0 AND i.type IN ('Invoice', 'Debit Memo')
THEN GREATEST(0, (CURRENT_DATE - i.date)::INT)
ELSE 0
END
) as max_overdue,
MAX(
CASE WHEN COALESCE(i.due_date, i.date) IS NOT NULL AND i.balance > 0 AND i.type IN ('Invoice', 'Debit Memo')
THEN GREATEST(0, (CURRENT_DATE - COALESCE(i.due_date, i.date))::INT)
ELSE 0
END
) as max_overdue_due
FROM acumatica_invoices i
WHERE i.balance > 0
AND i.status IN ('Open', 'Balanced')
GROUP BY i.customer
),
-- Most recent Payment/Prepayment per customer. Same expression as
-- get_ticket_customer_stats_bulk; effective date = COALESCE(doc_date, application_date).
last_payments AS (
SELECT DISTINCT ON (p.customer_id)
p.customer_id,
p.payment_amount,
COALESCE(p.doc_date, p.application_date)::date as pay_date
FROM acumatica_payments p
WHERE p.type IN ('Payment', 'Prepayment')
ORDER BY p.customer_id, COALESCE(p.doc_date, p.application_date) DESC NULLS LAST
)
SELECT
c.customer_id,
c.customer_name,
c.email_address,
COALESCE(c.is_active, true),
COALESCE(c.responded_this_month, false),
c.postpone_until,
c.postpone_reason,
c.created_at,
c.updated_at,
c.days_from_invoice_threshold,
c.customer_color_status,
COALESCE(cb.gross_bal, 0) - COALESCE(cb.cm_bal, 0),
COALESCE(cb.gross_bal, 0),
COALESCE(cb.gross_bal, 0),
COALESCE(cb.cm_bal, 0),
COALESCE(cb.inv_count, 0)::bigint,
COALESCE(cb.red_cnt, 0)::bigint,
COALESCE(cb.yellow_cnt, 0)::bigint,
COALESCE(cb.green_cnt, 0)::bigint,
COALESCE(cb.max_overdue, 0)::int,
COALESCE(cb.max_overdue_due, 0)::int,
COALESCE(c.exclude_from_payment_analytics, false),
COALESCE(c.exclude_from_customer_analytics, false),
COALESCE(c.is_test_customer, false),
now(),
c.organization_id,
COALESCE(c.source, 'acumatica'),
lp.pay_date,
lp.payment_amount
FROM acumatica_customers c
LEFT JOIN customer_balances cb ON c.customer_id = cb.customer
LEFT JOIN last_payments lp ON lp.customer_id = c.customer_id;
END;
$function$;

-- 4. Populate the new columns immediately so Last Payment is ready the moment the
--    frontend deploys (don't wait up to 5 min for the next cron tick).
SELECT refresh_cached_customer_balances();

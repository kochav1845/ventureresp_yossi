/*
  # Harden audit-trigger user-id cast against empty-string GUC (incident #15863)

  ## What was broken
  The BEFORE UPDATE audit triggers `log_invoice_change` (on acumatica_invoices)
  and `log_payment_change` (on acumatica_payments) read the acting user from a
  per-request GUC:

      v_user_id := current_setting('app.current_user_id', true)::uuid;

  The second argument `true` (missing_ok) only guards against the setting being
  *completely unset* (returns NULL). It does NOT guard against the setting being
  present but an EMPTY STRING: current_setting(...) then returns '' and ''::uuid
  raises `invalid input syntax for type uuid: ""`, which aborts the whole UPDATE.

  The empty string is produced upstream by the color-status RPCs
  (update_invoice_color_status / batch_update_invoice_color_status /
  *_by_ref / *_by_refs in 20260130111614) which call
  `set_config('app.current_user_id', p_user_id::text, true)`. When p_user_id is
  NULL, set_config stores '' (set_config coerces a NULL value to the empty
  string). On a pooled PostgREST connection that empty-string context can be
  observed by a later UPDATE — including the acumatica-invoice-incremental-sync
  edge function's PATCH /acumatica_invoices, which is what failed on 2026-11-26
  (PATCH 400, one invoice's update skipped; the next sync retries it).

  ## The fix
  Wrap the setting in NULLIF(..., '') so an empty string is treated exactly like
  "unset" (NULL), which the trigger already handles by falling back to
  NEW.last_modified_by. This is the minimal change: only the read line in each
  function is touched; all logging behaviour is otherwise identical.

  No table, trigger, policy, or signature changes — only CREATE OR REPLACE of the
  two trigger function bodies.
*/

-- Invoice audit trigger: tolerate an empty-string app.current_user_id.
CREATE OR REPLACE FUNCTION log_invoice_change()
RETURNS TRIGGER AS $$
DECLARE
  v_user_id uuid;
BEGIN
  v_user_id := NULLIF(current_setting('app.current_user_id', true), '')::uuid;

  IF v_user_id IS NULL THEN
    v_user_id := NEW.last_modified_by;
  END IF;

  IF TG_OP = 'UPDATE' AND v_user_id IS NOT NULL THEN
    IF OLD.color_status IS DISTINCT FROM NEW.color_status THEN
      INSERT INTO invoice_change_log (
        invoice_id, invoice_reference_number, changed_by, change_type,
        field_name, old_value, new_value
      ) VALUES (
        NEW.id, NEW.reference_number, v_user_id, 'color_status_change',
        'color_status', OLD.color_status, NEW.color_status
      );
    END IF;

    IF OLD.status IS DISTINCT FROM NEW.status THEN
      INSERT INTO invoice_change_log (
        invoice_id, invoice_reference_number, changed_by, change_type,
        field_name, old_value, new_value
      ) VALUES (
        NEW.id, NEW.reference_number, v_user_id, 'status_change',
        'status', OLD.status, NEW.status
      );
    END IF;

    IF OLD.balance IS DISTINCT FROM NEW.balance THEN
      INSERT INTO invoice_change_log (
        invoice_id, invoice_reference_number, changed_by, change_type,
        field_name, old_value, new_value
      ) VALUES (
        NEW.id, NEW.reference_number, v_user_id, 'balance_change',
        'balance', OLD.balance::text, NEW.balance::text
      );
    END IF;

    NEW.last_modified_at := now();
    IF v_user_id IS NOT NULL THEN
      NEW.last_modified_by := v_user_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Payment audit trigger: identical defect, same fix.
CREATE OR REPLACE FUNCTION log_payment_change()
RETURNS TRIGGER AS $$
DECLARE
  v_user_id uuid;
BEGIN
  v_user_id := NULLIF(current_setting('app.current_user_id', true), '')::uuid;

  IF v_user_id IS NULL THEN
    v_user_id := NEW.last_modified_by;
  END IF;

  IF TG_OP = 'UPDATE' AND v_user_id IS NOT NULL THEN
    IF OLD.status IS DISTINCT FROM NEW.status THEN
      INSERT INTO payment_change_log (
        payment_id, payment_reference_number, changed_by, change_type,
        field_name, old_value, new_value
      ) VALUES (
        NEW.id, NEW.reference_number, v_user_id, 'status_change',
        'status', OLD.status, NEW.status
      );
    END IF;

    NEW.last_modified_at := now();
    IF v_user_id IS NOT NULL THEN
      NEW.last_modified_by := v_user_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

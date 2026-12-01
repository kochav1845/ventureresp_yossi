/*
  # Admins can edit a user's name and basic details

  What changes: user_profiles gets four nullable columns -- first_name,
  last_name, phone, job_title -- and an admin-gated setter,
  admin_update_user_profile(). Nothing existing is rewritten or backfilled;
  every current row simply has NULL in the new columns until an admin saves.

  What a user sees: Manage Users -> a user -> "Edit Profile" opens a page where
  an admin sets first name, last name, phone and job title. Saving also sets
  full_name to "First Last", which is the name already shown across the app
  (collector pickers, search, assignments), so a rename shows up everywhere.

  Security: authenticated keeps NO direct UPDATE on these columns (the grant
  from 20261021210000 is unchanged), so a user cannot edit another user's
  details. The setter has the same two checks as admin_set_user_role(): the
  caller must be an admin, and the target must be in the caller's own org.
*/

ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS first_name text;
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS last_name  text;
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS phone      text;
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS job_title  text;

CREATE OR REPLACE FUNCTION public.admin_update_user_profile(
  p_user_id    uuid,
  p_first_name text,
  p_last_name  text,
  p_phone      text,
  p_job_title  text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_caller_org uuid;
  v_target_org uuid;
  v_first text := NULLIF(btrim(p_first_name), '');
  v_last  text := NULLIF(btrim(p_last_name), '');
BEGIN
  IF NOT is_admin() THEN
    RAISE EXCEPTION 'Only an admin can edit user profiles';
  END IF;

  SELECT organization_id INTO v_caller_org FROM user_profiles WHERE id = auth.uid();
  SELECT organization_id INTO v_target_org FROM user_profiles WHERE id = p_user_id;

  IF v_target_org IS NULL OR v_target_org IS DISTINCT FROM v_caller_org THEN
    RAISE EXCEPTION 'That user is not in your organization';
  END IF;

  IF v_first IS NULL AND v_last IS NULL THEN
    RAISE EXCEPTION 'Enter a first or last name';
  END IF;

  UPDATE user_profiles
     SET first_name = v_first,
         last_name  = v_last,
         full_name  = btrim(concat_ws(' ', v_first, v_last)),
         phone      = NULLIF(btrim(p_phone), ''),
         job_title  = NULLIF(btrim(p_job_title), ''),
         updated_at = now()
   WHERE id = p_user_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_user_profile(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_user_profile(uuid, text, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

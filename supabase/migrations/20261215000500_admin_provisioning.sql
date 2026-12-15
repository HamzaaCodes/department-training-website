-- =============================================================================
-- Ophthalmic Wet Lab: administrator provisioning
--
-- Used ONLY by scripts/create-admin.mjs (run by an operator with the
-- service-role key). service_role has no direct table privileges; it works
-- through these SECURITY DEFINER functions, like the rest of the server.
--
--   admin_provision_profile  : validate, then create/update an admin profile
--                              for an existing Supabase Auth user. With
--                              p_dry_run => true it only validates (used as a
--                              readiness check BEFORE any Auth user is created).
--   admin_set_profile_active : activate / deactivate an admin profile by email.
--
-- No tables, policies, grants on tables or existing data are changed.
-- =============================================================================

create or replace function public.admin_provision_profile(
  p_auth_user_id uuid,
  p_full_name    text,
  p_email        text,
  p_role         text default 'ADMIN',
  p_dry_run      boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- Must match the CHECK constraint on admin_profiles.role and
  -- ROLE_PERMISSIONS in server/lib/auth.mjs.
  c_allowed_roles constant text[] := array['ADMIN'];
  v_name   text := btrim(coalesce(p_full_name, ''));
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_role   text := upper(btrim(coalesce(p_role, 'ADMIN')));
  v_auth_email text;
  v_other  uuid;
  v_existing public.admin_profiles;
  v_profile  public.admin_profiles;
begin
  -- ---- input validation -----------------------------------------------------
  if char_length(v_name) not between 1 and 200 or v_name ~ '[[:cntrl:]]' then
    raise exception 'INVALID_FULL_NAME';
  end if;
  if char_length(v_email) not between 3 and 254
     or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'INVALID_EMAIL';
  end if;
  if not (v_role = any (c_allowed_roles)) then
    raise exception 'INVALID_ROLE';
  end if;

  if p_auth_user_id is null then
    if coalesce(p_dry_run, false) then
      -- Readiness check before the Auth user exists: the email must not be
      -- linked to any profile already (profiles are deleted with their user,
      -- so an existing profile here would belong to a different user).
      if exists (select 1 from public.admin_profiles where lower(email) = v_email) then
        -- Same email on an existing profile is fine only when re-linking the
        -- same Auth user, which the real (non-dry) call verifies.
        return jsonb_build_object('ready', true, 'existing_profile', true, 'role', v_role);
      end if;
      return jsonb_build_object('ready', true, 'existing_profile', false, 'role', v_role);
    end if;
    raise exception 'INVALID_AUTH_USER';
  end if;

  -- The Auth user must exist and own this email address.
  select lower(u.email) into v_auth_email from auth.users u where u.id = p_auth_user_id;
  if not found then
    raise exception 'AUTH_USER_NOT_FOUND';
  end if;
  if v_auth_email is distinct from v_email then
    raise exception 'EMAIL_MISMATCH';
  end if;

  -- The email must not belong to a profile of a different Auth user.
  select id into v_other from public.admin_profiles
   where lower(email) = v_email and auth_user_id <> p_auth_user_id;
  if found then
    raise exception 'EMAIL_IN_USE';
  end if;

  select * into v_existing from public.admin_profiles where auth_user_id = p_auth_user_id;

  if coalesce(p_dry_run, false) then
    return jsonb_build_object('ready', true, 'existing_profile', v_existing.id is not null, 'role', v_role);
  end if;

  -- ---- create or update -----------------------------------------------------
  insert into public.admin_profiles (auth_user_id, full_name, email, role, active)
  values (p_auth_user_id, v_name, v_email, v_role, true)
  on conflict (auth_user_id) do update
     set full_name = excluded.full_name,
         email     = excluded.email,
         role      = excluded.role,
         active    = true
  returning * into v_profile;

  -- Actor is the operator running the script, not an admin session: admin_id null.
  perform public._log_activity(
    null,
    case when v_existing.id is null then 'ADMIN_PROVISIONED' else 'ADMIN_PROFILE_UPDATED' end,
    'admin_profile',
    v_profile.id,
    jsonb_build_object('role', v_profile.role, 'reactivated', v_existing.id is not null and not v_existing.active, 'via', 'create-admin script')
  );

  return jsonb_build_object(
    'id', v_profile.id,
    'auth_user_id', v_profile.auth_user_id,
    'email', v_profile.email,
    'role', v_profile.role,
    'active', v_profile.active,
    'created', v_existing.id is null
  );
end;
$$;

create or replace function public.admin_set_profile_active(
  p_email  text,
  p_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_before public.admin_profiles;
  v_after  public.admin_profiles;
begin
  if char_length(v_email) not between 3 and 254
     or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'INVALID_EMAIL';
  end if;
  if p_active is null then
    raise exception 'INVALID_ACTIVE_FLAG';
  end if;

  select * into v_before from public.admin_profiles where lower(email) = v_email for update;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  update public.admin_profiles set active = p_active where id = v_before.id
  returning * into v_after;

  if v_before.active is distinct from p_active then
    perform public._log_activity(
      null,
      case when p_active then 'ADMIN_ACTIVATED' else 'ADMIN_DEACTIVATED' end,
      'admin_profile',
      v_after.id,
      jsonb_build_object('via', 'create-admin script')
    );
  end if;

  return jsonb_build_object('found', true, 'id', v_after.id, 'active', v_after.active, 'changed', v_before.active is distinct from p_active);
end;
$$;

-- ---------------------------------------------------------------------------
-- Execution: service_role ONLY. Explicit, independent of default privileges.
-- ---------------------------------------------------------------------------
revoke all on function public.admin_provision_profile(uuid, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.admin_set_profile_active(text, boolean) from public, anon, authenticated;
grant execute on function public.admin_provision_profile(uuid, text, text, text, boolean) to service_role;
grant execute on function public.admin_set_profile_active(text, boolean) to service_role;

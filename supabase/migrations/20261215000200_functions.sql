-- =============================================================================
-- Ophthalmic Wet Lab registration portal: business logic (RPC functions)
-- =============================================================================
-- All functions are SECURITY DEFINER and executable ONLY by service_role
-- (see the RLS migration). Netlify Functions call them after verifying the
-- caller (public submission, or an authenticated, active administrator).
-- Admin-scoped functions re-verify the admin id themselves (defence in depth).
--
-- Errors are raised with a stable, machine-readable MESSAGE (e.g.
-- CAPACITY_FULL) which the server maps to a friendly response.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public._require_admin(p_admin_id uuid)
returns public.admin_profiles
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin public.admin_profiles;
begin
  select * into v_admin from public.admin_profiles where id = p_admin_id and active;
  if not found then
    raise exception 'FORBIDDEN';
  end if;
  return v_admin;
end;
$$;

create or replace function public._log_activity(
  p_admin_id uuid, p_action text, p_entity_type text, p_entity_id uuid, p_details jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.admin_activity_logs (admin_id, action, entity_type, entity_id, details)
  values (p_admin_id, p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb));
$$;

create or replace function public._setting(p_key text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select value from public.app_settings where key = p_key), '{}'::jsonb);
$$;

-- Human-readable, race-free reference: PREFIX-YYYY-00001.
-- The counter row is updated atomically (row lock) so concurrent callers can
-- never receive the same number, and numbers are never reused.
create or replace function public._next_reference(p_kind text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_fmt    jsonb := public._setting('reference_format');
  v_year   integer := extract(year from (now() at time zone 'Asia/Karachi'))::integer;
  v_n      integer;
  v_prefix text;
  v_pad    integer := least(greatest(coalesce((v_fmt ->> 'padding')::integer, 5), 1), 10);
begin
  insert into public.reference_counters as rc (kind, year, last_value)
  values (p_kind, v_year, 1)
  on conflict (kind, year) do update set last_value = rc.last_value + 1
  returning last_value into v_n;

  v_prefix := case p_kind
    when 'APPLICATION' then coalesce(nullif(v_fmt ->> 'application_prefix', ''), 'OWT')
    when 'REGISTRATION' then coalesce(nullif(v_fmt ->> 'registration_prefix', ''), 'OWL')
  end;
  if v_prefix is null then
    raise exception 'INVALID_REFERENCE_KIND';
  end if;

  return v_prefix || '-' || v_year::text || '-' ||
    case when length(v_n::text) >= v_pad then v_n::text else lpad(v_n::text, v_pad, '0') end;
end;
$$;

create or replace function public._designation_label(p_code text, p_other text)
returns text
language sql
immutable
as $$
  select case p_code
    when 'RESIDENT' then 'Resident'
    when 'POSTGRADUATE_TRAINEE' then 'Postgraduate Trainee'
    when 'CONSULTANT' then 'Consultant'
    when 'OTHER' then coalesce('Other: ' || nullif(btrim(p_other), ''), 'Other')
    else p_code
  end;
$$;

-- Replace {{placeholder}} tokens. Unknown tokens are left untouched.
create or replace function public._render(p_text text, p_vars jsonb)
returns text
language plpgsql
immutable
as $$
declare
  v_key text;
  v_val text;
  v_out text := coalesce(p_text, '');
begin
  for v_key, v_val in select key, value from jsonb_each_text(coalesce(p_vars, '{}'::jsonb)) loop
    if v_key ~ '^[a-z_]+$' then
      v_out := regexp_replace(v_out, '\{\{\s*' || v_key || '\s*\}\}', replace(coalesce(v_val, ''), '\', '\\'), 'g');
    end if;
  end loop;
  return v_out;
end;
$$;

-- Template variables for a registration. CNIC / PMDC are NEVER included.
create or replace function public._registration_vars(p_registration_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'participant_name', r.full_name,
    'application_reference', r.application_reference,
    'registration_number', coalesce(r.registration_number, ''),
    'workshop_name', w.name,
    'designation', public._designation_label(r.designation, r.designation_other),
    'institution', r.institution,
    'email', r.email,
    'mobile_number', r.mobile_number,
    'status', r.status,
    'submitted_at', to_char(r.submitted_at at time zone 'Asia/Karachi', 'DD Mon YYYY, HH12:MI AM') || ' (PKT)'
  )
  from public.registrations r
  join public.workshops w on w.id = r.workshop_id
  where r.id = p_registration_id;
$$;

-- Cancel unsent drafts for a registration (they are stale after a status change).
create or replace function public._cancel_stale_drafts(p_registration_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.email_logs
     set delivery_status = 'cancelled', error_message = 'Superseded by a later status change'
   where registration_id = p_registration_id
     and delivery_status = 'draft';
$$;

-- Create an email DRAFT (outbox entry) for a registration from a template.
create or replace function public._create_status_email_draft(
  p_registration_id uuid, p_email_type text, p_admin_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tpl  public.email_templates;
  v_vars jsonb := public._registration_vars(p_registration_id);
  v_n    integer;
  v_id   uuid;
begin
  select * into v_tpl from public.email_templates where email_type = p_email_type;
  if not found then
    raise exception 'TEMPLATE_NOT_FOUND';
  end if;

  select count(*) + 1 into v_n
    from public.email_logs
   where registration_id = p_registration_id and email_type = p_email_type;

  insert into public.email_logs (
    registration_id, recipient, email_type, subject, body_text,
    delivery_status, idempotency_key, created_by
  )
  values (
    p_registration_id, v_vars ->> 'email', p_email_type,
    public._render(v_tpl.subject, v_vars), public._render(v_tpl.body, v_vars),
    'draft', p_email_type || ':' || p_registration_id::text || ':' || v_n::text, p_admin_id
  )
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public._availability_status(
  p_enabled boolean, p_open boolean, p_capacity integer, p_approved integer, p_threshold integer
)
returns text
language sql
immutable
as $$
  select case
    when not p_enabled or not p_open then 'CLOSED'
    when p_approved >= p_capacity then 'FULL'
    when (p_capacity - p_approved) <= p_threshold then 'LIMITED_SEATS'
    else 'OPEN'
  end;
$$;

-- ---------------------------------------------------------------------------
-- Admin profile lookup (used by the server on every privileged request)
-- ---------------------------------------------------------------------------
create or replace function public.get_admin_profile(p_auth_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', a.id, 'auth_user_id', a.auth_user_id, 'full_name', a.full_name,
    'email', a.email, 'role', a.role, 'active', a.active
  )
  from public.admin_profiles a
  where a.auth_user_id = p_auth_user_id;
$$;

create or replace function public.log_admin_activity(
  p_admin_id uuid, p_action text, p_entity_type text, p_entity_id uuid default null, p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_admin(p_admin_id);
  perform public._log_activity(p_admin_id, p_action, p_entity_type, p_entity_id, p_details);
end;
$$;

-- ---------------------------------------------------------------------------
-- Public: workshop availability (aggregate figures ONLY, no participant data)
-- ---------------------------------------------------------------------------
create or replace function public.get_workshop_availability(p_include_disabled boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(row_data order by sort_order, name), '[]'::jsonb)
  from (
    select w.sort_order, w.name,
      jsonb_build_object(
        'id', w.id,
        'slug', w.slug,
        'name', w.name,
        'description', w.description,
        'capacity', w.capacity,
        'approved', coalesce(c.approved, 0),
        'remaining', greatest(w.capacity - coalesce(c.approved, 0), 0),
        'status', public._availability_status(w.enabled, w.registration_open, w.capacity,
                                              coalesce(c.approved, 0), w.limited_seats_threshold)
      ) as row_data
    from public.workshops w
    left join lateral (
      select count(*)::integer as approved
      from public.registrations r
      where r.workshop_id = w.id and r.status = 'APPROVED'
    ) c on true
    where w.enabled or p_include_disabled
  ) s;
$$;

create or replace function public.get_public_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('eligibility', public._setting('eligibility'));
$$;

-- ---------------------------------------------------------------------------
-- Public: submit a registration (always starts as PENDING; consumes NO seat)
-- p_data contains already-validated, normalised, ENCRYPTED values.
-- Returns {status: 'created', ...} or {status: 'duplicate', ...}. Duplicate
-- details are for the server only and must never be sent to the client.
-- ---------------------------------------------------------------------------
create or replace function public.submit_registration(p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ws        public.workshops;
  v_approved  integer;
  v_policy    jsonb := public._setting('registration_policy');
  v_one_only  boolean := coalesce((v_policy ->> 'one_active_application_per_person')::boolean, true);
  v_email     text := lower(btrim(p_data ->> 'email'));
  v_dup       record;
  v_ref       text;
  v_id        uuid;
begin
  select * into v_ws from public.workshops where id = (p_data ->> 'workshop_id')::uuid;
  if not found or not v_ws.enabled then
    raise exception 'WORKSHOP_NOT_FOUND';
  end if;
  if not v_ws.registration_open then
    raise exception 'WORKSHOP_CLOSED';
  end if;
  select count(*) into v_approved from public.registrations
   where workshop_id = v_ws.id and status = 'APPROVED';
  if v_approved >= v_ws.capacity then
    raise exception 'WORKSHOP_FULL';
  end if;

  -- Duplicate check (CNIC hash, PMDC hash or email) among ACTIVE applications.
  select r.id, r.email, r.application_reference, r.full_name, w.name as workshop_name
    into v_dup
    from public.registrations r
    join public.workshops w on w.id = r.workshop_id
   where r.status in ('PENDING', 'APPROVED', 'WAITLISTED')
     and (r.cnic_lookup_hash = p_data ->> 'cnic_lookup_hash'
          or r.pmdc_lookup_hash = p_data ->> 'pmdc_lookup_hash'
          or r.email_normalized = v_email)
     and (r.workshop_id = v_ws.id or v_one_only)
   order by r.submitted_at
   limit 1;
  if found then
    return jsonb_build_object(
      'status', 'duplicate', 'existing_registration_id', v_dup.id,
      'existing_email', v_dup.email, 'existing_reference', v_dup.application_reference,
      'existing_name', v_dup.full_name, 'existing_workshop_name', v_dup.workshop_name
    );
  end if;

  v_ref := public._next_reference('APPLICATION');

  begin
    insert into public.registrations (
      application_reference, workshop_id, full_name, father_name, id_document_type,
      encrypted_cnic, cnic_lookup_hash, encrypted_pmdc_number, pmdc_lookup_hash,
      designation, designation_other, training_year, institution, mobile_number, email,
      phaco_experience, cases_performed, learning_expectations, declaration_accepted, status
    ) values (
      v_ref, v_ws.id, btrim(p_data ->> 'full_name'), btrim(p_data ->> 'father_name'),
      coalesce(p_data ->> 'id_document_type', 'CNIC'),
      p_data ->> 'encrypted_cnic', p_data ->> 'cnic_lookup_hash',
      p_data ->> 'encrypted_pmdc_number', p_data ->> 'pmdc_lookup_hash',
      p_data ->> 'designation', nullif(btrim(coalesce(p_data ->> 'designation_other', '')), ''),
      p_data ->> 'training_year', btrim(p_data ->> 'institution'), p_data ->> 'mobile_number',
      btrim(p_data ->> 'email'), p_data ->> 'phaco_experience',
      (p_data ->> 'cases_performed')::integer, nullif(btrim(coalesce(p_data ->> 'learning_expectations', '')), ''),
      coalesce((p_data ->> 'declaration_accepted')::boolean, false), 'PENDING'
    )
    returning id into v_id;
  exception when unique_violation then
    -- A concurrent identical submission won the race.
    select r.id, r.email, r.application_reference, r.full_name, w.name as workshop_name
      into v_dup
      from public.registrations r join public.workshops w on w.id = r.workshop_id
     where r.workshop_id = v_ws.id
       and r.status in ('PENDING', 'APPROVED', 'WAITLISTED')
       and (r.cnic_lookup_hash = p_data ->> 'cnic_lookup_hash'
            or r.pmdc_lookup_hash = p_data ->> 'pmdc_lookup_hash'
            or r.email_normalized = v_email)
     limit 1;
    return jsonb_build_object(
      'status', 'duplicate', 'existing_registration_id', v_dup.id,
      'existing_email', v_dup.email, 'existing_reference', v_dup.application_reference,
      'existing_name', v_dup.full_name, 'existing_workshop_name', v_dup.workshop_name
    );
  end;

  insert into public.registration_status_history (registration_id, previous_status, new_status, remarks)
  values (v_id, null, 'PENDING', 'Submitted via the public registration form');

  return jsonb_build_object(
    'status', 'created', 'registration_id', v_id, 'application_reference', v_ref,
    'workshop_id', v_ws.id, 'workshop_name', v_ws.name
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: APPROVE (atomic; cannot overbook)
-- 1. verify admin  2. lock the workshop row (serialises all capacity changes
-- for that workshop)  3. lock the registration  4. check status, enabled and
-- capacity  5. approve + assign registration number  6. history  7. confirmation
-- email DRAFT in the outbox  8. activity log. All in one transaction.
-- ---------------------------------------------------------------------------
create or replace function public.approve_registration(
  p_registration_id uuid, p_admin_id uuid, p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ws_id     uuid;
  v_ws        public.workshops;
  v_reg       public.registrations;
  v_approved  integer;
  v_number    text;
  v_email_id  uuid;
  v_type      text;
begin
  perform public._require_admin(p_admin_id);

  select workshop_id into v_ws_id from public.registrations where id = p_registration_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;

  -- Lock order everywhere: workshop(s) first, then registration.
  select * into v_ws from public.workshops where id = v_ws_id for update;
  select * into v_reg from public.registrations where id = p_registration_id for update;

  if v_reg.workshop_id <> v_ws.id then
    raise exception 'CONCURRENT_MODIFICATION';
  end if;
  if v_reg.status not in ('PENDING', 'WAITLISTED') then
    raise exception 'INVALID_STATUS_TRANSITION';
  end if;
  if not v_ws.enabled then
    raise exception 'WORKSHOP_DISABLED';
  end if;

  select count(*) into v_approved from public.registrations
   where workshop_id = v_ws.id and status = 'APPROVED';
  if v_approved >= v_ws.capacity then
    raise exception 'CAPACITY_FULL';
  end if;

  v_number := coalesce(v_reg.registration_number, public._next_reference('REGISTRATION'));
  v_type := case when v_reg.status = 'WAITLISTED' then 'WAITLIST_PROMOTION' else 'CONFIRMATION' end;

  update public.registrations
     set status = 'APPROVED', registration_number = v_number,
         approved_at = now(), reviewed_at = now(), cancelled_at = null
   where id = v_reg.id;

  insert into public.registration_status_history (registration_id, previous_status, new_status, changed_by, remarks)
  values (v_reg.id, v_reg.status, 'APPROVED', p_admin_id, nullif(btrim(coalesce(p_remarks, '')), ''));

  perform public._cancel_stale_drafts(v_reg.id);
  v_email_id := public._create_status_email_draft(v_reg.id, v_type, p_admin_id);

  perform public._log_activity(p_admin_id, 'registration.approve', 'registration', v_reg.id,
    jsonb_build_object('registration_number', v_number, 'workshop_id', v_ws.id));

  return jsonb_build_object(
    'registration_id', v_reg.id, 'status', 'APPROVED', 'registration_number', v_number,
    'email_log_id', v_email_id, 'email_type', v_type,
    'approved', v_approved + 1, 'capacity', v_ws.capacity,
    'remaining', greatest(v_ws.capacity - v_approved - 1, 0)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: other status changes (reject, waitlist, cancel, complete, reopen)
-- ---------------------------------------------------------------------------
create or replace function public.change_registration_status(
  p_registration_id uuid, p_new_status text, p_admin_id uuid, p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ws_id    uuid;
  v_reg      public.registrations;
  v_allowed  boolean;
  v_type     text;
  v_email_id uuid;
begin
  perform public._require_admin(p_admin_id);

  select workshop_id into v_ws_id from public.registrations where id = p_registration_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  perform 1 from public.workshops where id = v_ws_id for update;
  select * into v_reg from public.registrations where id = p_registration_id for update;

  v_allowed := case v_reg.status
    when 'PENDING'    then p_new_status in ('REJECTED', 'WAITLISTED', 'CANCELLED')
    when 'WAITLISTED' then p_new_status in ('REJECTED', 'CANCELLED', 'PENDING')
    when 'APPROVED'   then p_new_status in ('CANCELLED', 'COMPLETED')
    when 'REJECTED'   then p_new_status in ('PENDING')
    when 'CANCELLED'  then p_new_status in ('PENDING')
    else false
  end;
  if not coalesce(v_allowed, false) then
    raise exception 'INVALID_STATUS_TRANSITION';
  end if;

  begin
    update public.registrations
       set status = p_new_status,
           reviewed_at = case when p_new_status in ('REJECTED', 'WAITLISTED') then now() else reviewed_at end,
           cancelled_at = case when p_new_status = 'CANCELLED' then now()
                               when p_new_status = 'PENDING' then null
                               else cancelled_at end
     where id = v_reg.id;
  exception when unique_violation then
    -- Re-opening would create a second active application for the same person.
    raise exception 'DUPLICATE_ACTIVE';
  end;

  insert into public.registration_status_history (registration_id, previous_status, new_status, changed_by, remarks)
  values (v_reg.id, v_reg.status, p_new_status, p_admin_id, nullif(btrim(coalesce(p_remarks, '')), ''));

  perform public._cancel_stale_drafts(v_reg.id);
  v_type := case p_new_status
    when 'REJECTED' then 'REJECTION'
    when 'WAITLISTED' then 'WAITLIST'
    when 'CANCELLED' then 'CANCELLATION'
    else null
  end;
  if v_type is not null then
    v_email_id := public._create_status_email_draft(v_reg.id, v_type, p_admin_id);
  end if;

  perform public._log_activity(p_admin_id, 'registration.status.' || lower(p_new_status), 'registration', v_reg.id,
    jsonb_build_object('from', v_reg.status, 'to', p_new_status));

  return jsonb_build_object(
    'registration_id', v_reg.id, 'previous_status', v_reg.status, 'status', p_new_status,
    'email_log_id', v_email_id, 'email_type', v_type,
    'seat_released', v_reg.status = 'APPROVED'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: edit participant details / internal remarks / workshop
-- Only whitelisted keys are applied. Changing the workshop of an APPROVED
-- registration re-checks capacity under lock.
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_registration(
  p_registration_id uuid, p_admin_id uuid, p_changes jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reg        public.registrations;
  v_old_ws     uuid;
  v_new_ws     uuid;
  v_target     public.workshops;
  v_approved   integer;
  v_allowed    text[] := array[
    'full_name', 'father_name', 'designation', 'designation_other', 'training_year', 'institution',
    'mobile_number', 'email', 'phaco_experience', 'cases_performed', 'learning_expectations',
    'admin_remarks', 'workshop_id', 'id_document_type', 'encrypted_cnic', 'cnic_lookup_hash',
    'encrypted_pmdc_number', 'pmdc_lookup_hash'];
  v_keys       text[];
  v_bad        text[];
begin
  perform public._require_admin(p_admin_id);

  select array_agg(k) into v_keys from jsonb_object_keys(coalesce(p_changes, '{}'::jsonb)) k;
  if v_keys is null then
    raise exception 'NO_CHANGES';
  end if;
  select array_agg(k) into v_bad from unnest(v_keys) k where k <> all (v_allowed);
  if v_bad is not null then
    raise exception 'INVALID_FIELD';
  end if;

  select workshop_id into v_old_ws from public.registrations where id = p_registration_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  v_new_ws := coalesce((p_changes ->> 'workshop_id')::uuid, v_old_ws);

  -- Lock workshops in a deterministic order to avoid deadlocks.
  perform 1 from public.workshops where id in (v_old_ws, v_new_ws) order by id for update;
  select * into v_reg from public.registrations where id = p_registration_id for update;

  if v_new_ws <> v_reg.workshop_id then
    select * into v_target from public.workshops where id = v_new_ws;
    if not found then
      raise exception 'WORKSHOP_NOT_FOUND';
    end if;
    if v_reg.status = 'APPROVED' then
      if not v_target.enabled then
        raise exception 'WORKSHOP_DISABLED';
      end if;
      select count(*) into v_approved from public.registrations
       where workshop_id = v_new_ws and status = 'APPROVED';
      if v_approved >= v_target.capacity then
        raise exception 'CAPACITY_FULL';
      end if;
    end if;
  end if;

  begin
    update public.registrations set
      full_name = case when p_changes ? 'full_name' then btrim(p_changes ->> 'full_name') else full_name end,
      father_name = case when p_changes ? 'father_name' then btrim(p_changes ->> 'father_name') else father_name end,
      designation = case when p_changes ? 'designation' then p_changes ->> 'designation' else designation end,
      designation_other = case when p_changes ? 'designation_other'
                               then nullif(btrim(coalesce(p_changes ->> 'designation_other', '')), '')
                               else designation_other end,
      training_year = case when p_changes ? 'training_year' then p_changes ->> 'training_year' else training_year end,
      institution = case when p_changes ? 'institution' then btrim(p_changes ->> 'institution') else institution end,
      mobile_number = case when p_changes ? 'mobile_number' then p_changes ->> 'mobile_number' else mobile_number end,
      email = case when p_changes ? 'email' then btrim(p_changes ->> 'email') else email end,
      phaco_experience = case when p_changes ? 'phaco_experience' then p_changes ->> 'phaco_experience' else phaco_experience end,
      cases_performed = case when p_changes ? 'cases_performed' then (p_changes ->> 'cases_performed')::integer else cases_performed end,
      learning_expectations = case when p_changes ? 'learning_expectations'
                                   then nullif(btrim(coalesce(p_changes ->> 'learning_expectations', '')), '')
                                   else learning_expectations end,
      admin_remarks = case when p_changes ? 'admin_remarks'
                           then nullif(btrim(coalesce(p_changes ->> 'admin_remarks', '')), '')
                           else admin_remarks end,
      workshop_id = v_new_ws,
      id_document_type = case when p_changes ? 'id_document_type' then p_changes ->> 'id_document_type' else id_document_type end,
      encrypted_cnic = case when p_changes ? 'encrypted_cnic' then p_changes ->> 'encrypted_cnic' else encrypted_cnic end,
      cnic_lookup_hash = case when p_changes ? 'cnic_lookup_hash' then p_changes ->> 'cnic_lookup_hash' else cnic_lookup_hash end,
      encrypted_pmdc_number = case when p_changes ? 'encrypted_pmdc_number' then p_changes ->> 'encrypted_pmdc_number' else encrypted_pmdc_number end,
      pmdc_lookup_hash = case when p_changes ? 'pmdc_lookup_hash' then p_changes ->> 'pmdc_lookup_hash' else pmdc_lookup_hash end
    where id = v_reg.id;
  exception when unique_violation then
    raise exception 'DUPLICATE_ACTIVE';
  end;

  -- Only field NAMES are logged, never values.
  perform public._log_activity(p_admin_id, 'registration.update', 'registration', v_reg.id,
    jsonb_build_object('fields', to_jsonb(v_keys)));

  return jsonb_build_object('registration_id', v_reg.id, 'updated_fields', to_jsonb(v_keys));
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: listing, details, dashboard
-- ---------------------------------------------------------------------------
create or replace function public._filtered_registrations(p_filters jsonb)
returns setof public.registrations
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_search text := nullif(btrim(coalesce(p_filters ->> 'search', '')), '');
  v_like   text;
  v_inst   text := nullif(btrim(coalesce(p_filters ->> 'institution', '')), '');
  v_from   date := nullif(p_filters ->> 'date_from', '')::date;
  v_to     date := nullif(p_filters ->> 'date_to', '')::date;
begin
  if v_search is not null then
    v_like := '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
    select r.*
    from public.registrations r
    where (nullif(p_filters ->> 'workshop_id', '') is null or r.workshop_id = (p_filters ->> 'workshop_id')::uuid)
      and (nullif(p_filters ->> 'status', '') is null or r.status = p_filters ->> 'status')
      and (nullif(p_filters ->> 'designation', '') is null or r.designation = p_filters ->> 'designation')
      and (v_inst is null or r.institution ilike '%' || replace(replace(replace(v_inst, '\', '\\'), '%', '\%'), '_', '\_') || '%')
      and (v_from is null or r.submitted_at >= (v_from::timestamp at time zone 'Asia/Karachi'))
      and (v_to is null or r.submitted_at < ((v_to + 1)::timestamp at time zone 'Asia/Karachi'))
      and (v_like is null
           or r.application_reference ilike v_like
           or coalesce(r.registration_number, '') ilike v_like
           or r.full_name ilike v_like
           or r.email ilike v_like
           or r.institution ilike v_like
           or r.mobile_number ilike v_like);
end;
$$;

create or replace function public.admin_list_registrations(p_admin_id uuid, p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_page      integer := greatest(coalesce((p_filters ->> 'page')::integer, 1), 1);
  v_size      integer := least(greatest(coalesce((p_filters ->> 'page_size')::integer, 25), 1), 100);
  v_sort      text := coalesce(p_filters ->> 'sort', 'submitted_desc');
  v_total     integer;
  v_rows      jsonb;
begin
  perform public._require_admin(p_admin_id);

  select count(*) into v_total from public._filtered_registrations(p_filters);

  select coalesce(jsonb_agg(x.j order by x.rn), '[]'::jsonb) into v_rows
  from (
    select row_number() over (order by
             case when v_sort = 'submitted_asc' then r.submitted_at end asc,
             case when v_sort = 'name_asc' then lower(r.full_name) end asc,
             case when v_sort = 'reference_asc' then r.application_reference end asc,
             r.submitted_at desc) as rn,
           jsonb_build_object(
             'id', r.id, 'application_reference', r.application_reference,
             'registration_number', r.registration_number, 'full_name', r.full_name,
             'institution', r.institution, 'designation', r.designation,
             'designation_label', public._designation_label(r.designation, r.designation_other),
             'workshop_id', r.workshop_id, 'workshop_name', w.name,
             'submitted_at', r.submitted_at, 'status', r.status,
             'email', r.email, 'mobile_number', r.mobile_number,
             'payment_status', p.payment_status
           ) as j
    from public._filtered_registrations(p_filters) r
    join public.workshops w on w.id = r.workshop_id
    left join public.payment_records p on p.registration_id = r.id
    order by rn
    offset (v_page - 1) * v_size
    limit v_size
  ) x;

  return jsonb_build_object('total', v_total, 'page', v_page, 'page_size', v_size, 'rows', v_rows);
end;
$$;

-- Returns everything for the details page, INCLUDING the encrypted CNIC/PMDC
-- blobs. The server strips them unless the admin explicitly reveals them.
create or replace function public.admin_get_registration(p_admin_id uuid, p_registration_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb;
begin
  perform public._require_admin(p_admin_id);

  select jsonb_build_object(
    'registration', to_jsonb(r) - 'cnic_lookup_hash' - 'pmdc_lookup_hash'
                    || jsonb_build_object('designation_label', public._designation_label(r.designation, r.designation_other)),
    'workshop', jsonb_build_object('id', w.id, 'name', w.name, 'capacity', w.capacity, 'enabled', w.enabled),
    'payment', (select to_jsonb(p) from public.payment_records p where p.registration_id = r.id),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', h.id, 'previous_status', h.previous_status, 'new_status', h.new_status,
               'remarks', h.remarks, 'created_at', h.created_at, 'changed_by_name', a.full_name)
             order by h.created_at, h.id)
      from public.registration_status_history h
      left join public.admin_profiles a on a.id = h.changed_by
      where h.registration_id = r.id), '[]'::jsonb),
    'emails', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'recipient', e.recipient, 'email_type', e.email_type, 'subject', e.subject,
               'body_text', e.body_text, 'additional_instructions', e.additional_instructions,
               'delivery_status', e.delivery_status, 'error_message', e.error_message,
               'attempts', e.attempts, 'sent_at', e.sent_at, 'created_at', e.created_at,
               'provider_message_id', e.provider_message_id)
             order by e.created_at desc)
      from public.email_logs e
      where e.registration_id = r.id), '[]'::jsonb)
  )
  into v_result
  from public.registrations r
  join public.workshops w on w.id = r.workshop_id
  where r.id = p_registration_id;

  if v_result is null then
    raise exception 'NOT_FOUND';
  end if;
  return v_result;
end;
$$;

create or replace function public.admin_dashboard_stats(p_admin_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_counts  jsonb;
  v_ws      jsonb := public.get_workshop_availability(true);
begin
  perform public._require_admin(p_admin_id);

  select jsonb_build_object(
    'total', count(*),
    'pending', count(*) filter (where status = 'PENDING'),
    'approved', count(*) filter (where status = 'APPROVED'),
    'rejected', count(*) filter (where status = 'REJECTED'),
    'waitlisted', count(*) filter (where status = 'WAITLISTED'),
    'cancelled', count(*) filter (where status = 'CANCELLED'),
    'completed', count(*) filter (where status = 'COMPLETED')
  ) into v_counts
  from public.registrations;

  return jsonb_build_object(
    'counts', v_counts,
    'confirmed_participants', (v_counts ->> 'approved')::integer,
    'remaining_seats', (select coalesce(sum((w ->> 'remaining')::integer), 0)
                          from jsonb_array_elements(v_ws) w
                         where (select enabled from public.workshops where id = (w ->> 'id')::uuid)),
    'fully_booked_workshops', (select count(*) from jsonb_array_elements(v_ws) w
                                where (w ->> 'approved')::integer >= (w ->> 'capacity')::integer),
    'workshops', v_ws,
    'failed_emails', (select count(*) from public.email_logs where delivery_status = 'failed'),
    'pending_drafts', (select count(*) from public.email_logs where delivery_status = 'draft'),
    'recent', coalesce((
      select jsonb_agg(j order by submitted_at desc) from (
        select r.submitted_at, jsonb_build_object(
          'id', r.id, 'application_reference', r.application_reference, 'full_name', r.full_name,
          'workshop_name', w.name, 'status', r.status, 'submitted_at', r.submitted_at) as j
        from public.registrations r join public.workshops w on w.id = r.workshop_id
        order by r.submitted_at desc limit 8) t), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_export_registrations(p_admin_id uuid, p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
-- volatile: it records the export in admin_activity_logs
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows jsonb;
begin
  perform public._require_admin(p_admin_id);
  -- Standard export: NO CNIC / PMDC data.
  select coalesce(jsonb_agg(jsonb_build_object(
           'registration_number', r.registration_number,
           'application_reference', r.application_reference,
           'full_name', r.full_name,
           'institution', r.institution,
           'designation', public._designation_label(r.designation, r.designation_other),
           'training_year', r.training_year,
           'workshop_name', w.name,
           'mobile_number', r.mobile_number,
           'email', r.email,
           'status', r.status,
           'payment_status', coalesce(p.payment_status, ''),
           'submitted_at', r.submitted_at
         ) order by w.sort_order, w.name, r.registration_number nulls last, r.submitted_at), '[]'::jsonb)
    into v_rows
    from (select * from public._filtered_registrations(p_filters) limit 20000) r
    join public.workshops w on w.id = r.workshop_id
    left join public.payment_records p on p.registration_id = r.id;

  perform public._log_activity(p_admin_id, 'registration.export', 'registration', null,
    jsonb_build_object('rows', jsonb_array_length(v_rows), 'filters', p_filters - 'search'));
  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: workshops
-- ---------------------------------------------------------------------------
create or replace function public.admin_upsert_workshop(p_admin_id uuid, p_workshop_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ws        public.workshops;
  v_approved  integer;
  v_capacity  integer;
begin
  perform public._require_admin(p_admin_id);

  if p_workshop_id is null then
    insert into public.workshops (slug, name, description, capacity, enabled, registration_open,
                                  limited_seats_threshold, sort_order)
    values (
      p_data ->> 'slug', btrim(p_data ->> 'name'), nullif(btrim(coalesce(p_data ->> 'description', '')), ''),
      (p_data ->> 'capacity')::integer,
      coalesce((p_data ->> 'enabled')::boolean, true),
      coalesce((p_data ->> 'registration_open')::boolean, true),
      coalesce((p_data ->> 'limited_seats_threshold')::integer, 2),
      coalesce((p_data ->> 'sort_order')::integer, 0)
    )
    returning * into v_ws;
    perform public._log_activity(p_admin_id, 'workshop.create', 'workshop', v_ws.id, '{}'::jsonb);
    return to_jsonb(v_ws);
  end if;

  select * into v_ws from public.workshops where id = p_workshop_id for update;
  if not found then
    raise exception 'NOT_FOUND';
  end if;

  v_capacity := coalesce((p_data ->> 'capacity')::integer, v_ws.capacity);
  select count(*) into v_approved from public.registrations
   where workshop_id = v_ws.id and status = 'APPROVED';
  if v_capacity < v_approved then
    raise exception 'CAPACITY_BELOW_APPROVED';
  end if;

  update public.workshops set
    name = coalesce(nullif(btrim(p_data ->> 'name'), ''), name),
    description = case when p_data ? 'description' then nullif(btrim(coalesce(p_data ->> 'description', '')), '') else description end,
    capacity = v_capacity,
    enabled = coalesce((p_data ->> 'enabled')::boolean, enabled),
    registration_open = coalesce((p_data ->> 'registration_open')::boolean, registration_open),
    limited_seats_threshold = coalesce((p_data ->> 'limited_seats_threshold')::integer, limited_seats_threshold),
    sort_order = coalesce((p_data ->> 'sort_order')::integer, sort_order)
  where id = v_ws.id
  returning * into v_ws;

  perform public._log_activity(p_admin_id, 'workshop.update', 'workshop', v_ws.id,
    jsonb_build_object('fields', (select jsonb_agg(k) from jsonb_object_keys(p_data) k)));
  return to_jsonb(v_ws);
end;
$$;

create or replace function public.admin_list_workshops(p_admin_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_admin(p_admin_id);
  return coalesce((
    select jsonb_agg(to_jsonb(w) || jsonb_build_object(
      'approved', coalesce(c.approved, 0),
      'pending', coalesce(c.pending, 0),
      'waitlisted', coalesce(c.waitlisted, 0),
      'remaining', greatest(w.capacity - coalesce(c.approved, 0), 0),
      'availability_status', public._availability_status(w.enabled, w.registration_open, w.capacity,
                                                         coalesce(c.approved, 0), w.limited_seats_threshold)
    ) order by w.sort_order, w.name)
    from public.workshops w
    left join lateral (
      select count(*) filter (where r.status = 'APPROVED')::integer as approved,
             count(*) filter (where r.status = 'PENDING')::integer as pending,
             count(*) filter (where r.status = 'WAITLISTED')::integer as waitlisted
      from public.registrations r where r.workshop_id = w.id
    ) c on true
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: payments (independent from approval)
-- ---------------------------------------------------------------------------
create or replace function public.admin_upsert_payment(p_admin_id uuid, p_registration_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.payment_records;
begin
  perform public._require_admin(p_admin_id);
  perform 1 from public.registrations where id = p_registration_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;

  insert into public.payment_records as pr (registration_id, amount, payment_status, payment_reference, verified_by, remarks)
  values (
    p_registration_id, (p_data ->> 'amount')::numeric, coalesce(p_data ->> 'payment_status', 'UNPAID'),
    nullif(btrim(coalesce(p_data ->> 'payment_reference', '')), ''), p_admin_id,
    nullif(btrim(coalesce(p_data ->> 'remarks', '')), '')
  )
  on conflict (registration_id) do update set
    amount = case when p_data ? 'amount' then (p_data ->> 'amount')::numeric else pr.amount end,
    payment_status = coalesce(p_data ->> 'payment_status', pr.payment_status),
    payment_reference = case when p_data ? 'payment_reference'
                             then nullif(btrim(coalesce(p_data ->> 'payment_reference', '')), '') else pr.payment_reference end,
    remarks = case when p_data ? 'remarks' then nullif(btrim(coalesce(p_data ->> 'remarks', '')), '') else pr.remarks end,
    verified_by = p_admin_id
  returning * into v_row;

  perform public._log_activity(p_admin_id, 'payment.' || lower(v_row.payment_status), 'registration', p_registration_id, '{}'::jsonb);
  return to_jsonb(v_row);
end;
$$;

-- ---------------------------------------------------------------------------
-- Email outbox
-- ---------------------------------------------------------------------------

-- Render a template for a registration (extra vars e.g. dashboard_link).
create or replace function public.render_email_template(
  p_email_type text, p_registration_id uuid, p_extra jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tpl  public.email_templates;
  v_vars jsonb;
begin
  select * into v_tpl from public.email_templates where email_type = p_email_type;
  if not found then
    raise exception 'TEMPLATE_NOT_FOUND';
  end if;
  v_vars := public._registration_vars(p_registration_id);
  if v_vars is null then
    raise exception 'NOT_FOUND';
  end if;
  v_vars := v_vars || coalesce(p_extra, '{}'::jsonb);
  return jsonb_build_object(
    'email_type', p_email_type,
    'recipient', v_vars ->> 'email',
    'subject', public._render(v_tpl.subject, v_vars),
    'body_text', public._render(v_tpl.body, v_vars)
  );
end;
$$;

create or replace function public.create_email_log(p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.email_logs;
begin
  insert into public.email_logs (
    registration_id, recipient, email_type, subject, body_text, additional_instructions,
    delivery_status, idempotency_key, created_by
  ) values (
    nullif(p_data ->> 'registration_id', '')::uuid, p_data ->> 'recipient', p_data ->> 'email_type',
    p_data ->> 'subject', p_data ->> 'body_text', nullif(p_data ->> 'additional_instructions', ''),
    coalesce(p_data ->> 'delivery_status', 'queued'), nullif(p_data ->> 'idempotency_key', ''),
    nullif(p_data ->> 'created_by', '')::uuid
  )
  on conflict (idempotency_key) do nothing
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.email_logs where idempotency_key = p_data ->> 'idempotency_key';
    return to_jsonb(v_row) || jsonb_build_object('already_exists', true);
  end if;
  return to_jsonb(v_row) || jsonb_build_object('already_exists', false);
end;
$$;

-- Claim an email for sending. Only ONE caller can claim it (row update with a
-- status guard), which prevents duplicate sends from double clicks or two
-- administrators. Content may be edited only while unsent.
create or replace function public.claim_email_for_sending(
  p_email_id uuid,
  p_subject text default null,
  p_body_text text default null,
  p_additional_instructions text default null,
  p_recipient text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.email_logs;
begin
  update public.email_logs set
    delivery_status = 'sending',
    attempts = attempts + 1,
    last_attempt_at = now(),
    error_message = null,
    subject = coalesce(nullif(btrim(p_subject), ''), subject),
    body_text = coalesce(nullif(p_body_text, ''), body_text),
    additional_instructions = case when p_additional_instructions is null then additional_instructions
                                   else nullif(btrim(p_additional_instructions), '') end,
    recipient = coalesce(nullif(btrim(p_recipient), ''), recipient)
  where id = p_email_id
    and (delivery_status in ('draft', 'queued', 'failed')
         or (delivery_status = 'sending' and last_attempt_at < now() - interval '5 minutes'))
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.email_logs where id = p_email_id;
    if not found then
      raise exception 'NOT_FOUND';
    elsif v_row.delivery_status = 'sent' then
      raise exception 'EMAIL_ALREADY_SENT';
    elsif v_row.delivery_status = 'sending' then
      raise exception 'EMAIL_SEND_IN_PROGRESS';
    else
      raise exception 'EMAIL_CANCELLED';
    end if;
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.complete_email_send(
  p_email_id uuid, p_success boolean, p_provider_message_id text default null, p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.email_logs;
begin
  update public.email_logs set
    delivery_status = case when p_success then 'sent' else 'failed' end,
    provider_message_id = coalesce(p_provider_message_id, provider_message_id),
    error_message = case when p_success then null else left(coalesce(p_error, 'Unknown error'), 2000) end,
    sent_at = case when p_success then now() else sent_at end
  where id = p_email_id and delivery_status = 'sending'
  returning * into v_row;
  if v_row.id is null then
    raise exception 'EMAIL_NOT_SENDING';
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.discard_email_draft(p_admin_id uuid, p_email_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.email_logs;
begin
  perform public._require_admin(p_admin_id);
  update public.email_logs set delivery_status = 'cancelled', error_message = 'Discarded by administrator'
   where id = p_email_id and delivery_status in ('draft', 'failed', 'queued')
  returning * into v_row;
  if v_row.id is null then
    raise exception 'EMAIL_NOT_DISCARDABLE';
  end if;
  perform public._log_activity(p_admin_id, 'email.discard', 'email', p_email_id, '{}'::jsonb);
  return to_jsonb(v_row);
end;
$$;

-- System emails eligible for automatic retry (admin-edited emails such as
-- confirmations are retried by an administrator from the dashboard).
create or replace function public.list_retryable_emails(p_max_attempts integer default 5, p_limit integer default 25)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(e) order by e.created_at), '[]'::jsonb)
  from (
    select * from public.email_logs
    where email_type in ('ACKNOWLEDGEMENT', 'ADMIN_NOTIFICATION', 'DUPLICATE_NOTICE')
      and (delivery_status in ('queued', 'failed')
           or (delivery_status = 'sending' and last_attempt_at < now() - interval '5 minutes'))
      and attempts < p_max_attempts
      and created_at > now() - interval '3 days'
    order by created_at
    limit p_limit
  ) e;
$$;

-- ---------------------------------------------------------------------------
-- Templates & settings
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_email_templates(p_admin_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_admin(p_admin_id);
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.email_type) from public.email_templates t), '[]'::jsonb);
end;
$$;

create or replace function public.admin_update_email_template(
  p_admin_id uuid, p_email_type text, p_subject text, p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.email_templates;
begin
  perform public._require_admin(p_admin_id);
  update public.email_templates set subject = btrim(p_subject), body = p_body, updated_by = p_admin_id
   where email_type = p_email_type
  returning * into v_row;
  if v_row.email_type is null then
    raise exception 'TEMPLATE_NOT_FOUND';
  end if;
  perform public._log_activity(p_admin_id, 'template.update', 'email_template', null,
    jsonb_build_object('email_type', p_email_type));
  return to_jsonb(v_row);
end;
$$;

create or replace function public.get_app_settings()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from public.app_settings;
$$;

create or replace function public.admin_update_setting(p_admin_id uuid, p_key text, p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_admin(p_admin_id);
  if p_key not in ('reference_format', 'eligibility', 'registration_policy', 'notifications', 'retention') then
    raise exception 'INVALID_SETTING';
  end if;
  insert into public.app_settings (key, value, updated_by) values (p_key, p_value, p_admin_id)
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by;
  perform public._log_activity(p_admin_id, 'setting.update', 'setting', null, jsonb_build_object('key', p_key));
  return public.get_app_settings();
end;
$$;

create or replace function public.admin_recent_activity(p_admin_id uuid, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_admin(p_admin_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id, 'action', l.action, 'entity_type', l.entity_type, 'entity_id', l.entity_id,
      'details', l.details, 'created_at', l.created_at, 'admin_name', a.full_name) order by l.created_at desc)
    from (select * from public.admin_activity_logs order by created_at desc limit least(greatest(p_limit, 1), 200)) l
    left join public.admin_profiles a on a.id = l.admin_id
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Abuse prevention: fixed-window rate limit. Returns TRUE when allowed.
-- ---------------------------------------------------------------------------
create or replace function public.check_rate_limit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits   integer;
begin
  insert into public.rate_limits as rl (bucket, window_start, hits)
  values (p_bucket, v_window, 1)
  on conflict (bucket, window_start) do update set hits = rl.hits + 1
  returning hits into v_hits;

  -- Opportunistic cleanup: rate-limit rows are kept for at most 24 hours.
  if random() < 0.05 then
    delete from public.rate_limits where window_start < now() - interval '24 hours';
  end if;

  return v_hits <= p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention: delete records older than the configured retention period.
-- Cascades remove status history, email logs and payment records.
-- Reference counters are kept, so numbers are never reused.
-- ---------------------------------------------------------------------------
create or replace function public.purge_expired_data()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ret        jsonb := public._setting('retention');
  v_reg_days   integer := greatest(coalesce((v_ret ->> 'registration_days')::integer, 730), 30);
  v_log_days   integer := greatest(coalesce((v_ret ->> 'activity_log_days')::integer, 1095), 30);
  v_regs       integer;
  v_logs       integer;
  v_rate       integer;
  v_emails     integer;
begin
  delete from public.registrations
   where submitted_at < now() - make_interval(days => v_reg_days)
     and status not in ('PENDING', 'WAITLISTED');
  get diagnostics v_regs = row_count;

  delete from public.email_logs
   where registration_id is null and created_at < now() - make_interval(days => v_reg_days);
  get diagnostics v_emails = row_count;

  delete from public.admin_activity_logs where created_at < now() - make_interval(days => v_log_days);
  get diagnostics v_logs = row_count;

  delete from public.rate_limits where window_start < now() - interval '24 hours';
  get diagnostics v_rate = row_count;

  return jsonb_build_object('registrations_deleted', v_regs, 'orphan_emails_deleted', v_emails,
                            'activity_logs_deleted', v_logs, 'rate_limit_rows_deleted', v_rate);
end;
$$;

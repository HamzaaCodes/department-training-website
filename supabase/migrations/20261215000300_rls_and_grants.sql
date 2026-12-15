-- =============================================================================
-- Row Level Security, privileges and function execution rights
-- =============================================================================
-- Model
--   * anon (public website visitors): NO table access, NO function access.
--     Public data (aggregate availability) is served by Netlify Functions.
--   * authenticated: may READ non-secret columns ONLY if they are an active
--     administrator (RLS policy using is_admin()). Encrypted CNIC/PMDC columns
--     and lookup hashes are never granted. No direct writes at all.
--   * service_role (server only, Netlify Functions): executes the RPCs.
-- =============================================================================

-- Helper used by RLS policies.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.admin_profiles
    where auth_user_id = auth.uid() and active
  );
$$;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
alter table public.admin_profiles              enable row level security;
alter table public.workshops                   enable row level security;
alter table public.registrations               enable row level security;
alter table public.registration_status_history enable row level security;
alter table public.email_logs                  enable row level security;
alter table public.payment_records             enable row level security;
alter table public.admin_activity_logs         enable row level security;
alter table public.email_templates             enable row level security;
alter table public.app_settings                enable row level security;
alter table public.reference_counters          enable row level security;
alter table public.rate_limits                 enable row level security;

-- ---------------------------------------------------------------------------
-- Strip default privileges, then grant the minimum
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- Admin read access (non-secret columns only)
grant select on public.workshops, public.registration_status_history, public.email_logs,
                public.payment_records, public.email_templates
  to authenticated;
grant select (id, auth_user_id, full_name, email, role, active, created_at) on public.admin_profiles to authenticated;
grant select (
  id, application_reference, registration_number, workshop_id, full_name, father_name, id_document_type,
  designation, designation_other, training_year, institution, mobile_number, email, phaco_experience,
  cases_performed, learning_expectations, declaration_accepted, status, admin_remarks, submitted_at,
  reviewed_at, approved_at, cancelled_at, created_at, updated_at
) on public.registrations to authenticated;
-- NOTE: encrypted_cnic, encrypted_pmdc_number, cnic_lookup_hash and
-- pmdc_lookup_hash are deliberately NOT granted to any client role.

create policy admin_profiles_self_or_admin on public.admin_profiles
  for select to authenticated
  using (auth_user_id = auth.uid() or public.is_admin());

create policy workshops_admin_read on public.workshops
  for select to authenticated using (public.is_admin());

create policy registrations_admin_read on public.registrations
  for select to authenticated using (public.is_admin());

create policy status_history_admin_read on public.registration_status_history
  for select to authenticated using (public.is_admin());

create policy email_logs_admin_read on public.email_logs
  for select to authenticated using (public.is_admin());

create policy payment_records_admin_read on public.payment_records
  for select to authenticated using (public.is_admin());

create policy email_templates_admin_read on public.email_templates
  for select to authenticated using (public.is_admin());

-- admin_activity_logs, app_settings, reference_counters, rate_limits:
-- RLS enabled with NO policies and NO grants => no client access at all.

-- ---------------------------------------------------------------------------
-- Function execution: service_role only (except is_admin for RLS)
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on function public.is_admin() to authenticated;

-- Future functions created by the migration owner are not executable by
-- client roles unless granted explicitly.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema public grant execute on functions to service_role;

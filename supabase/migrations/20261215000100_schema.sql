-- =============================================================================
-- Ophthalmic Wet Lab registration portal: core schema
-- =============================================================================
-- Conventions
--   * UUID primary keys (gen_random_uuid, core since PostgreSQL 13).
--   * Status / role values are TEXT with CHECK constraints (easy to extend).
--   * CNIC / PMDC numbers are NEVER stored in plain text. The application
--     encrypts them (AES-256-GCM) before they reach the database and stores a
--     keyed HMAC for duplicate detection. Keys live only in server env vars.
--   * Every table has Row Level Security enabled (see the RLS migration).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Shared trigger: keep updated_at current
-- ---------------------------------------------------------------------------
create or replace function public.tg_set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_profiles: authorised administrators (linked to Supabase Auth users)
-- ---------------------------------------------------------------------------
create table public.admin_profiles (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid not null unique references auth.users (id) on delete cascade,
  full_name     text not null check (char_length(btrim(full_name)) between 1 and 200),
  email         text not null check (char_length(email) between 3 and 254),
  -- Add future roles here AND in server/lib/permissions.mjs.
  role          text not null default 'ADMIN' check (role in ('ADMIN')),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index admin_profiles_email_key on public.admin_profiles (lower(email));
create trigger admin_profiles_updated_at before update on public.admin_profiles
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- workshops: capacity is ONLY stored here (never hard-coded in the frontend)
-- ---------------------------------------------------------------------------
create table public.workshops (
  id                      uuid primary key default gen_random_uuid(),
  slug                    text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name                    text not null check (char_length(btrim(name)) between 1 and 200),
  description             text check (description is null or char_length(description) <= 2000),
  capacity                integer not null check (capacity between 0 and 10000),
  -- enabled = workshop is active at all (disabled workshops are hidden & cannot be approved into)
  enabled                 boolean not null default true,
  -- registration_open = public applications are being accepted
  registration_open       boolean not null default true,
  -- "LIMITED SEATS" is shown when remaining seats <= this threshold
  limited_seats_threshold integer not null default 2 check (limited_seats_threshold between 0 and 10000),
  sort_order              integer not null default 0,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create trigger workshops_updated_at before update on public.workshops
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- registrations
-- ---------------------------------------------------------------------------
create table public.registrations (
  id                       uuid primary key default gen_random_uuid(),
  application_reference    text not null unique,
  -- Assigned ONLY on approval (unique confirmed registration number)
  registration_number      text unique,
  workshop_id              uuid not null references public.workshops (id) on delete restrict,

  full_name                text not null check (char_length(btrim(full_name)) between 2 and 120),
  father_name              text not null check (char_length(btrim(father_name)) between 2 and 120),

  id_document_type         text not null default 'CNIC' check (id_document_type in ('CNIC', 'FOREIGN_ID')),
  encrypted_cnic           text not null check (encrypted_cnic like 'v1:%'),
  cnic_lookup_hash         text not null check (cnic_lookup_hash ~ '^[0-9a-f]{64}$'),
  encrypted_pmdc_number    text not null check (encrypted_pmdc_number like 'v1:%'),
  pmdc_lookup_hash         text not null check (pmdc_lookup_hash ~ '^[0-9a-f]{64}$'),

  designation              text not null check (designation in ('RESIDENT', 'POSTGRADUATE_TRAINEE', 'CONSULTANT', 'OTHER')),
  designation_other        text check (designation_other is null or char_length(designation_other) <= 100),
  training_year            text not null check (char_length(training_year) between 1 and 50),
  institution              text not null check (char_length(btrim(institution)) between 2 and 200),
  mobile_number            text not null check (mobile_number ~ '^\+?[0-9]{10,15}$'),
  email                    text not null check (char_length(email) between 3 and 254 and position('@' in email) > 1),
  email_normalized         text generated always as (lower(btrim(email))) stored,

  phaco_experience         text not null check (phaco_experience in ('NONE', 'OBSERVED', 'SUPERVISED', 'INDEPENDENT', 'NOT_APPLICABLE')),
  cases_performed          integer check (cases_performed is null or cases_performed between 0 and 100000),
  learning_expectations    text check (learning_expectations is null or char_length(learning_expectations) <= 2000),
  declaration_accepted     boolean not null check (declaration_accepted = true),

  status                   text not null default 'PENDING'
                           check (status in ('PENDING', 'APPROVED', 'REJECTED', 'WAITLISTED', 'CANCELLED', 'COMPLETED')),
  admin_remarks            text check (admin_remarks is null or char_length(admin_remarks) <= 5000),

  submitted_at             timestamptz not null default now(),
  reviewed_at              timestamptz,
  approved_at              timestamptz,
  cancelled_at             timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  -- An approved / completed registration must carry a registration number
  constraint registrations_number_when_approved
    check (status not in ('APPROVED', 'COMPLETED') or registration_number is not null),
  constraint registrations_designation_other
    check (designation <> 'OTHER' or (designation_other is not null and char_length(btrim(designation_other)) > 0))
);

create trigger registrations_updated_at before update on public.registrations
  for each row execute function public.tg_set_updated_at();

-- Duplicate protection: one ACTIVE application per person per workshop.
-- Rejected / cancelled / completed applications do not block a new one, so
-- corrections and repeat participation remain possible.
create unique index registrations_active_cnic_per_workshop
  on public.registrations (workshop_id, cnic_lookup_hash)
  where status in ('PENDING', 'APPROVED', 'WAITLISTED');
create unique index registrations_active_pmdc_per_workshop
  on public.registrations (workshop_id, pmdc_lookup_hash)
  where status in ('PENDING', 'APPROVED', 'WAITLISTED');
create unique index registrations_active_email_per_workshop
  on public.registrations (workshop_id, email_normalized)
  where status in ('PENDING', 'APPROVED', 'WAITLISTED');

create index registrations_workshop_status_idx on public.registrations (workshop_id, status);
create index registrations_status_idx on public.registrations (status);
create index registrations_submitted_at_idx on public.registrations (submitted_at desc);
create index registrations_cnic_hash_idx on public.registrations (cnic_lookup_hash);
create index registrations_pmdc_hash_idx on public.registrations (pmdc_lookup_hash);
create index registrations_email_idx on public.registrations (email_normalized);
create index registrations_institution_idx on public.registrations (lower(institution));

-- ---------------------------------------------------------------------------
-- registration_status_history (append-only audit trail)
-- ---------------------------------------------------------------------------
create table public.registration_status_history (
  id               uuid primary key default gen_random_uuid(),
  registration_id  uuid not null references public.registrations (id) on delete cascade,
  previous_status  text,
  new_status       text not null,
  changed_by       uuid references public.admin_profiles (id) on delete set null,
  remarks          text check (remarks is null or char_length(remarks) <= 5000),
  created_at       timestamptz not null default now()
);
create index registration_status_history_reg_idx
  on public.registration_status_history (registration_id, created_at);

-- ---------------------------------------------------------------------------
-- email_logs: email log AND outbox / retry queue
--   draft    : prepared (e.g. confirmation after approval), awaiting admin
--   queued   : ready to send (system emails)
--   sending  : claimed by a sender (guards against duplicate sends)
--   sent     : accepted by Resend
--   failed   : last attempt failed; can be retried
--   cancelled: discarded draft
-- ---------------------------------------------------------------------------
create table public.email_logs (
  id                   uuid primary key default gen_random_uuid(),
  registration_id      uuid references public.registrations (id) on delete cascade,
  recipient            text not null check (char_length(recipient) between 3 and 1000),
  email_type           text not null check (email_type in (
                         'ACKNOWLEDGEMENT', 'ADMIN_NOTIFICATION', 'CONFIRMATION', 'REJECTION',
                         'WAITLIST', 'WAITLIST_PROMOTION', 'CANCELLATION', 'DUPLICATE_NOTICE', 'CUSTOM')),
  subject              text not null check (char_length(subject) between 1 and 300),
  body_text            text not null check (char_length(body_text) <= 20000),
  additional_instructions text check (additional_instructions is null or char_length(additional_instructions) <= 5000),
  provider_message_id  text,
  delivery_status      text not null default 'queued'
                       check (delivery_status in ('draft', 'queued', 'sending', 'sent', 'failed', 'cancelled')),
  error_message        text check (error_message is null or char_length(error_message) <= 2000),
  attempts             integer not null default 0 check (attempts >= 0),
  idempotency_key      text unique,
  last_attempt_at      timestamptz,
  created_by           uuid references public.admin_profiles (id) on delete set null,
  sent_at              timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create trigger email_logs_updated_at before update on public.email_logs
  for each row execute function public.tg_set_updated_at();
create index email_logs_registration_idx on public.email_logs (registration_id, created_at desc);
create index email_logs_status_idx on public.email_logs (delivery_status, email_type);

-- ---------------------------------------------------------------------------
-- payment_records: optional, independent from approval (no gateway)
-- One current record per registration.
-- ---------------------------------------------------------------------------
create table public.payment_records (
  id                 uuid primary key default gen_random_uuid(),
  registration_id    uuid not null unique references public.registrations (id) on delete cascade,
  amount             numeric(12, 2) check (amount is null or amount >= 0),
  payment_status     text not null default 'UNPAID' check (payment_status in ('PAID', 'UNPAID')),
  payment_reference  text check (payment_reference is null or char_length(payment_reference) <= 200),
  verified_by        uuid references public.admin_profiles (id) on delete set null,
  remarks            text check (remarks is null or char_length(remarks) <= 2000),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create trigger payment_records_updated_at before update on public.payment_records
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- admin_activity_logs (no personal data in `details`)
-- ---------------------------------------------------------------------------
create table public.admin_activity_logs (
  id           uuid primary key default gen_random_uuid(),
  admin_id     uuid references public.admin_profiles (id) on delete set null,
  action       text not null check (char_length(action) between 1 and 100),
  entity_type  text not null check (char_length(entity_type) between 1 and 50),
  entity_id    uuid,
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index admin_activity_logs_created_idx on public.admin_activity_logs (created_at desc);
create index admin_activity_logs_entity_idx on public.admin_activity_logs (entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- email_templates: editable defaults for every email type
-- ---------------------------------------------------------------------------
create table public.email_templates (
  email_type  text primary key check (email_type in (
                'ACKNOWLEDGEMENT', 'ADMIN_NOTIFICATION', 'CONFIRMATION', 'REJECTION',
                'WAITLIST', 'WAITLIST_PROMOTION', 'CANCELLATION', 'DUPLICATE_NOTICE')),
  subject     text not null check (char_length(subject) between 1 and 300),
  body        text not null check (char_length(body) between 1 and 20000),
  updated_by  uuid references public.admin_profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);
create trigger email_templates_updated_at before update on public.email_templates
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- app_settings: configurable behaviour (reference formats, eligibility, ...)
-- ---------------------------------------------------------------------------
create table public.app_settings (
  key         text primary key check (key ~ '^[a-z_]+$'),
  value       jsonb not null,
  updated_by  uuid references public.admin_profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);
create trigger app_settings_updated_at before update on public.app_settings
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- reference_counters: gap-tolerant, race-free sequence per kind & year
-- ---------------------------------------------------------------------------
create table public.reference_counters (
  kind        text not null check (kind in ('APPLICATION', 'REGISTRATION')),
  year        integer not null check (year between 2000 and 2999),
  last_value  integer not null default 0 check (last_value >= 0),
  primary key (kind, year)
);

-- ---------------------------------------------------------------------------
-- rate_limits: abuse prevention. Keys are keyed hashes of the client IP (the
-- raw IP is never stored) and rows are purged after 24 hours.
-- ---------------------------------------------------------------------------
create table public.rate_limits (
  bucket        text not null check (char_length(bucket) between 1 and 200),
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (bucket, window_start)
);
create index rate_limits_window_idx on public.rate_limits (window_start);

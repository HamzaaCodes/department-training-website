# Registration Portal: Architecture

Ophthalmic Wet Lab · Department of Ophthalmology · Nishtar Hospital, Multan

## 1. Audit of the existing site (Phase 1)

| Area | Finding | Decision |
| --- | --- | --- |
| Framework | Astro 7.5, `output: "static"`, sitemap integration | Keep static output. No SSR adapter needed. |
| Content | All copy in `src/data/siteConfig.js` | Portal CTA text added there (`workshopRegistration`); workshops/capacities live in the **database**, not in config. |
| Styling | Plain CSS design system in `src/styles/global.css` (burgundy `#970024` / white) | New isolated files: `portal.css` (public portal) and `admin.css` (dashboard), reusing the same tokens. |
| Hosting | Netlify, static `dist/`, security headers | Add Netlify Functions (`netlify/functions`), one rewrite, stricter headers for `/admin/*`. |
| Env vars | None previously; `.env*` already gitignored | `.env.example` with placeholders; secrets only in Netlify env. |
| Existing sections | Hero, About, Expertise, HOD message, Programs, Gallery, credits, SEO… | Content untouched. A homepage CTA section is inserted after Programs. **One registration journey:** every registration button is "Workshop Registration" → `/registration/` (the Google Form links were removed; `/register*` redirects). The Cataract Surgery Training card is information only (its PKR 3,000 fee is scoped to that programme). |

## 2. System overview

```
Browser (public)                     Browser (admin)
  /registration  ──fetch──┐            /admin/*  (static shells, no data)
  homepage CTA            │              │  Supabase Auth (anon key) → access token
                          ▼              ▼
                 Netlify Functions  /api/*   (Node 24, esbuild)
                   • validate (server/lib/validation.mjs)
                   • verify admin JWT + role on EVERY admin call
                   • encrypt CNIC/PMDC (AES-256-GCM) + HMAC lookup hashes
                   • send email via Resend (outbox + retries)
                          │ service-role key (server only)
                          ▼
                 Supabase PostgreSQL
                   • RLS on every table; client roles have no write access
                   • business rules in SECURITY DEFINER functions
                     (atomic approval, capacity, references, outbox)
```

### Why the business logic lives in Postgres functions
* **Seat capacity is enforced atomically.** `approve_registration` locks the workshop row (`SELECT … FOR UPDATE`), counts approved registrations, approves, assigns the registration number and writes the confirmation-email outbox entry in one transaction. Concurrent approvals for the same workshop are serialised, so overbooking is impossible.
* The same SQL is exercised by the automated tests (PGlite runs the real migrations), so the tests check the production logic directly.
* Netlify Functions stay thin: authentication, validation, encryption, email.

## 3. Routes

| Route | Type | Notes |
| --- | --- | --- |
| `/registration/` | static | Live availability + 4-step form |
| `/registration/success/` | static, noindex | Generic confirmation (same for new and duplicate submissions) |
| `/registration/status` | not implemented | Optional in the brief; omitted to avoid an enumeration surface. Applicants receive status by email. |
| `/admin/`, `/admin/registrations/`, `/admin/workshops/`, `/admin/reports/`, `/admin/settings/` | static shells | Data via authenticated API only |
| `/admin/registrations/view/?id=<id>` | Static page; data from `/api/get-registration-details` | **Canonical** detail URL (Review links, admin notification email). A real file, so direct navigation and refresh work everywhere. Built by `server/lib/admin-urls.mjs`. |
| `/admin/registrations/<id>` | Forced Netlify rewrite → `/admin/registrations/view/` | Legacy form from earlier emails; still works and the page switches the address bar to the canonical URL. `force = true` is required for `netlify dev`. |
| `/admin/login/`, `/admin/reset-password/` | static | Supabase Auth sign-in and password reset |

## 4. API (Netlify Functions, `/api/<name>`)

| Function | Method | Auth | Purpose |
| --- | --- | --- | --- |
| `get-workshop-availability` | GET | public | Aggregate figures only (capacity, approved, remaining, status) |
| `submit-registration` | POST | public, rate-limited, honeypot | Validate → encrypt → `submit_registration` → acknowledgement + admin notification |
| `admin-config` | GET | public | Supabase URL + anon key (public by design) |
| `admin-me` | GET | admin | Session/role check |
| `admin-dashboard` | GET | admin | Statistics |
| `admin-list-registrations` | GET | admin | Search, filters, pagination |
| `get-registration-details` | GET | admin | Details; `reveal=1` decrypts CNIC/PMDC (logged) |
| `admin-update-registration` | PATCH | admin | Edit details/remarks (re-encrypts corrected IDs) |
| `admin-approve-registration` | POST | admin | Atomic approval |
| `admin-reject- / -waitlist- / -cancel- / -complete- / -reopen-registration` | POST | admin | Status transitions |
| `admin-update-payment` | POST | admin | Fee paid/unpaid, amount, reference, remarks |
| `admin-email-template` | GET | admin | Render a template for a registration |
| `admin-send-email` | POST | admin | Send/retry a draft, compose (idempotent), discard |
| `admin-workshops` / `admin-update-workshop` | GET / POST, PATCH | admin | Workshops & capacity |
| `admin-export-registrations` | GET | admin | CSV/JSON export (no CNIC/PMDC) |
| `admin-settings` | GET, PATCH | admin | Settings & templates |
| `admin-activity` | GET | admin | Activity log |
| `process-email-queue` | scheduled (15 min) | n/a | Retries failed system emails |
| `purge-expired-data` | scheduled (daily) | n/a | Retention policy |

The server never trusts client-supplied status, capacity, role or registration number: these fields are ignored or rejected.

## 5. Data model (summary)

See `supabase/migrations/`. Tables: `admin_profiles`, `workshops`, `registrations`, `registration_status_history`, `email_logs` (log **and** outbox), `payment_records`, `admin_activity_logs`, plus `email_templates`, `app_settings`, `reference_counters`, `rate_limits`.

Additions to the brief's schema, and why:
* `registrations.pmdc_lookup_hash` lets duplicates be detected by PMDC number as well as CNIC.
* `registrations.id_document_type` supports foreign IDs when the department enables them.
* `registrations.designation_other` holds the free-text designation when "Other" is chosen.
* `registrations.email_normalized` (generated) supports case-insensitive email duplicate checks.
* `COMPLETED` status lets attended participants stop occupying seats, which allows repeat participation in later sessions.
* `workshops.registration_open` is separate from `enabled`, so a workshop can be closed to new applications while staying active.
* `workshops.limited_seats_threshold` makes the "LIMITED SEATS" status configurable.
* `email_logs.body_text`, `additional_instructions`, `attempts`, `idempotency_key` and `last_attempt_at` turn the log into a retry queue with duplicate-send protection.

### Status lifecycle

```
PENDING ──approve──▶ APPROVED ──complete──▶ COMPLETED
   │  ╲                 │
   │   waitlist        cancel (releases seat)
   │     ▼              ▼
   │  WAITLISTED ──approve (promotion)──▶ APPROVED
   ├─reject──▶ REJECTED ──reopen──▶ PENDING
   └─cancel──▶ CANCELLED ──reopen──▶ PENDING
```
Only `APPROVED` counts towards capacity. Pending applications never reserve seats.

### References
* Application reference: `OWT-2026-00001`, assigned at submission.
* Registration number: `OWL-2026-00001`, assigned at approval.

Both come from `reference_counters` (an atomic per-year counter), so they are unique and never reused. Prefixes and padding are configurable in Admin → Settings.

## 6. Email flow

1. **Submission:** acknowledgement to the applicant, plus a notification to the administrators (recipients come from Settings or `ADMIN_NOTIFICATION_EMAIL`). Both are sent after the response is returned (`context.waitUntil`). If sending fails, the rows stay `failed` and `process-email-queue` retries them up to 5 times.
2. **Approval / waitlist / rejection / cancellation:** the database creates an email **draft** in the same transaction. The admin previews it, edits the subject, body and additional instructions, then sends it. Approval and sending are separate operations, so a Resend failure never undoes an approval or releases a seat.
3. **Duplicate-send protection:** an email row is "claimed" with a guarded update (`draft|queued|failed → sending`), so only one sender can claim it. Resend also receives an `Idempotency-Key` derived from the row id and its content. A row that is already `sent` cannot be sent again.
4. **Duplicate submissions:** the submitter sees the same success page as for a new application, and a notice goes to the email address **on file**. This prevents anyone from probing whether a CNIC or PMDC number is registered.

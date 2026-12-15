# Registration Portal: Security & Privacy

## Personal data handled
Applicant name, father's name, **CNIC / national ID**, **PMDC registration number**, designation, training year, institution, mobile number, email, workshop choice, experience, learning goals and declaration time.

## Controls

| Risk | Control |
| --- | --- |
| Exposure of CNIC/PMDC at rest | AES-256-GCM field-level encryption in the Netlify Functions before storage. Random IV per value, and the field name is bound as AAD so values can't be swapped between columns. Keys exist only in Netlify env vars. |
| Duplicate detection without plaintext | Keyed HMAC-SHA256 lookup hashes (separate key). Not reversible without the key. |
| Unauthorised reads | RLS on every table. `anon` has no table or function access. `authenticated` users can read only if they hold an active admin profile, and never the encrypted or hash columns (column-level grants). All app access goes through server functions using the service role. |
| Privilege escalation via UI | Every admin endpoint verifies the Supabase JWT with Supabase Auth, loads the admin profile, checks `active`, and checks the role's permission (`server/lib/auth.mjs`). SQL functions re-check the admin id. Hidden buttons are never relied on. |
| Overbooking / race conditions | `approve_registration` locks the workshop row and checks capacity within one transaction. Lock ordering is consistent (workshop, then registration) to avoid deadlocks. |
| Tampering with status, capacity or numbers | The server ignores client-supplied status, capacity, role and registration numbers. Registration numbers are generated in SQL. |
| Account enumeration | Duplicate submissions get the same response as new ones. The duplicate notice goes to the email on file, not to the submitter. "Forgot password" always gives the same message. |
| Sensitive data in emails, exports, logs | Templates have no CNIC/PMDC variables. Standard CSV exports exclude them. Logs record ids and codes only. Admin activity logs store field *names*, not values. A test asserts that no CNIC/PMDC appears in logs, emails or exports. |
| Viewing sensitive fields | Hidden by default. An explicit "Reveal" calls the API with `reveal=1`, which requires the `registrations.reveal_sensitive` permission and writes an activity-log entry. |
| Spam / abuse | Honeypot field, plus a per-network rate limit (5/hour, 20/day). The IP is stored only as a keyed hash, for up to 24 hours. |
| XSS | The admin UI builds the DOM with `textContent` only. Emails escape all content. `/admin/*` has a strict CSP (`script-src 'self'`, no inline scripts), `frame-ancestors 'none'`, `no-store` and `noindex`. |
| CSV injection | Cells starting with `= + - @` are prefixed with an apostrophe. |
| Open redirect | The login `next=` parameter is restricted to `/admin/...` paths. |
| Email relay abuse | Admin-composed emails always go to the participant's address on file, so the recipient can't be overridden. |
| Administrator provisioning | No public sign-up. `create-admin` (service-role key, run by an operator) works only through `admin_provision_profile` / `admin_set_profile_active`: SECURITY DEFINER, executable by `service_role` only (revoked from PUBLIC, anon and authenticated), role allow-list (`ADMIN`) and input validation inside the database, Auth user email must match, each change logged. `service_role` has no direct table privileges. |
| Accidental real email from test environments | `EMAIL_MODE` must be set explicitly: `resend` delivers, `mock` captures locally (no network code, refused in the production context), anything else sends nothing. Mock captures are redacted, git-ignored and outside the build. `create-admin --invite` and "Forgot password" (Supabase Auth emails) are blocked in mock mode. |
| Duplicate confirmation emails | A guarded claim (`→ sending`), a sent-state check and a Resend `Idempotency-Key`. Compose requests carry a client request id, so double-clicks create one email. |

## Retention & deletion
* Registrations older than `retention.registration_days` (default **730 days**) are deleted daily by `purge-expired-data`, unless they are still pending or waitlisted. Deletion cascades to the status history, emails and fee records. Admin activity logs are kept for `activity_log_days` (default 1095). Rate-limit rows are kept for at most 24 hours.
* Deleted rows remain in Supabase backups until those expire, according to your backup/PITR window. Backed-up CNIC/PMDC values are encrypted.
* For an individual deletion request, an admin can cancel or reject the application. Permanent deletion of a single record can be done by an authorised database administrator: `delete from registrations where id = '<id>';`.

## Secrets
Keep all of these in Netlify environment variables, and nowhere else (not in Git, the database or email): `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `CNIC_ENCRYPTION_KEY`, `PMDC_ENCRYPTION_KEY`, `CNIC_LOOKUP_HMAC_KEY` (and any `*_PREVIOUS` rotation keys).

CNIC and PMDC numbers are encrypted with **two independent keys** (AES-256-GCM, field-bound AAD), so one key alone cannot decrypt the other field. Production and testing have separate key sets; production refuses missing, malformed, all-zero or duplicated keys. `service_role` has no table privileges (migration 6), so even the server key can reach data only through the audited database functions.

`.env` files are gitignored, and only `.env.example` (placeholders) is committed.

## Known limitations / recommendations
* Admin sessions use Supabase's browser storage (localStorage). XSS is mitigated by the strict CSP and `textContent` rendering. Shorten the JWT expiry in Supabase if you want shorter sessions.
* Recommended next step: Supabase MFA (TOTP) for admin accounts. This needs a TOTP challenge step added to `/admin/login/`, and an `aal2` check in `requireAdmin`. Neither is implemented yet.
* The PGlite test suite runs on one connection. The multi-connection concurrency test (`npm run test:concurrency`) should be run against a local or staging Supabase before go-live.

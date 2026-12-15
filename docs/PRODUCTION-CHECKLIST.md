# Production checklist: Ophthalmic Wet Lab registration portal

Status as of 2026-12-15. Production Supabase project: `ophthalmic-wetlab-production` (ref `kguoybpndzfuvmbhkrjm`, Mumbai).
The testing project (`ubnhadwbohevigjwnuse`) is untouched and stays for local development.

## Already done (verified)

| Area | State |
| --- | --- |
| Database schema | 6 migrations applied; a read-only comparison of production against the repository migrations matches on tables (11), columns (104), constraints, indexes (34), functions (43, SECURITY DEFINER, `service_role`-only), triggers (7), RLS policies (7), table and column grants |
| Least privilege | Migration 6 applied: `service_role` has **no** direct table access (`permission denied for table admin_profiles` via the API), as designed |
| Seed data | Suturing on Silicon Pads 16 · Squint Station 4 · Primary Eyelid Laceration and Eyelid Defect Repair 8 · 8 email templates · 5 settings |
| Clean data | 0 registrations, 0 emails, 0 fee records, 0 admins, 0 auth users: no synthetic records |
| Auth | Public sign-ups **disabled** (`disable_signup: true`); minimum password length 12 |
| Provisioning | `create-admin` reaches production through the RPCs; dry run OK; anon key refused (401) |
| Netlify site | `ophthalmicwetlabnmc` (https://ophthalmicwetlabnmc.netlify.app), account `hamzaazam-dev` (Free plan), linked to GitHub `main`: **a push to `main` deploys** |
| Netlify variables | Set and verified (values compared, never printed): `SUPABASE_URL` (production project), `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CNIC_ENCRYPTION_KEY`, `PMDC_ENCRYPTION_KEY`, `CNIC_LOOKUP_HMAC_KEY`, `APP_BASE_URL`. Free plan: ordinary variables, all contexts/scopes (secret flag and per-context values are refused on Free) |
| Site URL | `site.url` = https://ophthalmicwetlabnmc.netlify.app; `check:links --prod` passes |
| Supabase Auth URLs | Site URL `https://ophthalmicwetlabnmc.netlify.app`; redirect `…/admin/reset-password/` (pushed and verified 2026-12-15) |
| Netlify contexts | Branch deploys limited to `main`; deploy previews off (read back 2026-12-15) |
| Netlify build | `netlify build --context production` with the real site configuration: 14 pages, 24 functions, no secret in output or artefacts (not deployed) |
| Email | **Deliberately pending** until the department confirms its addresses: `EMAIL_MODE`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `ADMIN_NOTIFICATION_EMAIL`, `RESEND_API_KEY` unset. The system fails closed: registrations, reviews and approvals work; no email is sent; each email is kept as "Not sent (email setup pending)" on its registration; System status shows "Email setup pending"; the applicant success page does not promise an email; password reset by email is hidden |
| Keys | Fresh production CNIC, PMDC and lookup keys: distinct, not shared with testing, stored outside the repo in `%USERPROFILE%\.ophthalmic-wetlab-production\production-secrets.env` (restricted to your Windows account) |

## Still needed from you

1. **Move the production secrets file into a password manager** (DB password and 3 keys). Then keep the file, or delete it once the keys are in Netlify and backed up. Losing the encryption keys makes CNIC/PMDC unreadable.
2. ~~**Lock down Netlify contexts (Free plan).**~~ Already in place (branch deploys `main` only, previews off). Keep it that way. The production keys apply to every deploy context, so only production builds may run: Netlify → project `ophthalmicwetlabnmc` → Project configuration → Build & deploy → Continuous deployment → **Branches and deploy contexts → Configure**: Production branch `main`; **Branch deploys: None**; **Deploy previews: None** (don't deploy pull requests). Save. Optionally restrict project access to yourself (Team members).
3. **Resend sending domain.** A `*.netlify.app` address cannot send email. You need a domain whose DNS you (or IT) control, e.g. `mail.<department-domain>`, added in Resend → Domains, and its DNS records (SPF, DKIM, optional DMARC) published. `onboarding@resend.dev` works for a delivery test to your own Resend account address only.
4. **Reply-to address:** a monitored departmental mailbox.
5. **Admin notification recipient:** stays unset until you confirm it. Alerts are skipped (with a System status warning) until it is set in Admin → Settings → Notifications, or via `ADMIN_NOTIFICATION_EMAIL`.
6. **First administrator(s):** names and official email addresses.

## Deployment steps (in order; from step 2 on, nothing has been run)

1. ~~Netlify login, link, `site.url`, environment variables~~: done 2026-12-15.
2. ~~Supabase Auth URLs~~: done 2026-12-15.
3. **Email variables** once you have them (no values printed):
   ```
   node scripts/production/configure-netlify-env.mjs --site ophthalmicwetlabnmc --site-url https://ophthalmicwetlabnmc.netlify.app --free-plan --email-from "registrations@<verified-domain>" --reply-to "<monitored address>" [--admin-email "<confirmed address>"] --apply
   node scripts/production/configure-netlify-env.mjs --site ophthalmicwetlabnmc --site-url https://ophthalmicwetlabnmc.netlify.app --free-plan --verify
   ```
4. **RESEND_API_KEY:** Netlify → Project configuration → Environment variables → Add a variable → key `RESEND_API_KEY`, "Same value for all deploy contexts" (Free plan), paste the key there yourself.
5. **Email delivery test (controlled inbox only).** Put `RESEND_API_KEY`, `EMAIL_FROM` and `EMAIL_REPLY_TO` in a file outside the repo, e.g. `%USERPROFILE%\.ophthalmic-wetlab-production\resend-test.env`, then:
   ```
   node --env-file=%USERPROFILE%\.ophthalmic-wetlab-production\resend-test.env scripts/production/send-test-emails.mjs --check-only
   node --env-file=... scripts/production/send-test-emails.mjs --to <your inbox> --confirm-to <your inbox> --site-url https://ophthalmicwetlabnmc.netlify.app
   ```
   This sends the 8 templates once, marked `[TEST]`, to that single address. No database is touched.
6. **Review, commit and push** (your approval): the working tree has all changes uncommitted.
7. **Deploy** (your approval): `npx netlify-cli deploy --build --prod`, or push to `main` (the site auto-deploys from it). Do step 2 of "Still needed" (lock-down) first.
8. **Create the first admin** (no participant emails involved):
    ```
    SUPABASE_URL=https://kguoybpndzfuvmbhkrjm.supabase.co SUPABASE_SERVICE_ROLE_KEY=<from dashboard, typed into your own terminal> node scripts/create-admin.mjs --email <official address> --name "<name>" --invite
    ```
    (`--invite` needs real email in that shell: `EMAIL_MODE=resend`.) Or create the user in Supabase → Authentication → Add user, then run the script without `--invite` to attach the admin profile.
9. **Post-deploy smoke test:** open `/admin/settings/` → System status shows **Ready**, with only the notification warning if no recipient is set yet. Submit **one** application with your own details, approve it, check the emails arrive, then cancel it. Ask me for a cleanup query if you want it removed.

## While email is pending

* Applicants see "Email notifications are not active yet … the department will contact you".
* Admins: Settings → System status shows the five pending settings; each registration lists its emails as "Not sent (email setup pending)". Once email is configured, open a registration and use "Edit & retry"/"Send" for anything that should still go out (nothing is sent automatically for old items).
* Admin accounts: create them with `create-admin` **without** `--invite` (one-time password printed once, no email). Password reset by email is hidden; reset with `create-admin --reset-password`.
* Supabase Auth's own emails (invitations, password resets) also need a custom SMTP sender (Supabase → Authentication → Emails → SMTP, e.g. Resend SMTP) once the departmental domain is confirmed; Supabase's built-in sender only delivers to project team members.
* Do not set only some email settings: `EMAIL_MODE=resend` without a valid `RESEND_API_KEY`/`EMAIL_FROM` makes every API call refuse to start (by design). Set them together.

## Known limitations

- No MFA for admins yet (recommended next step).
- No bulk re-encryption tool for key rotation; the `*_PREVIOUS` keys cover decryption during rotation.
- The Cataract Surgery Training is information only (by decision).
- The testing project still uses single-key mode for PMDC (allowed only outside production). See DEPLOYMENT.md → Operations to migrate it.

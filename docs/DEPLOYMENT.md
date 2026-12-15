# Registration Portal: Setup & Deployment

Nothing in this guide happens automatically. Each step is performed by an authorised person.

## 0. Prerequisites

* Node.js 22.23.4 or newer (Node 24 recommended), with `npm install` already run.
* Accounts: **Supabase**, **Resend**, and the existing **Netlify** site.
* Optional: [Supabase CLI](https://supabase.com/docs/guides/cli) and [Netlify CLI](https://docs.netlify.com/cli/get-started/) (`npx netlify-cli`).

## 1. Supabase (database + admin authentication)

1. Create a project in a region close to Pakistan (for example Mumbai, `ap-south-1`). Choose a strong database password and store it in a password manager.
2. **Apply the migrations** in `supabase/migrations/` **in filename order**. Either:
   * **Supabase CLI:** `supabase link --project-ref <ref>` and then `supabase db push`, or
   * **SQL editor:** paste and run each file in order:
     1. `20261215000100_schema.sql`, the tables, constraints and indexes
     2. `20261215000200_functions.sql`, the business-logic functions
     3. `20261215000300_rls_and_grants.sql`, RLS and privileges
     4. `20261215000400_seed_data.sql`, the 3 workshops, email templates and default settings
     5. `20261215000500_admin_provisioning.sql`, the two service-only functions used by `create-admin` (`admin_provision_profile`, `admin_set_profile_active`)
     6. `20261215000600_service_role_least_privilege.sql`, removes the table privileges Supabase grants to `service_role` by default (a new Supabase project grants them; the design requires function-only access)

   `service_role` deliberately has **no direct table privileges**: the server and `create-admin` work only through these SECURITY DEFINER functions. Do not "fix" a `permission denied for table …` error by granting table access; apply the missing migration instead.
3. Verify the seed data:
   ```sql
   select name, capacity from public.workshops order by sort_order;
   -- Suturing on Silicon Pads 16 · Squint Station 4 · Primary Eyelid Laceration and Eyelid Defect Repair 8
   ```
4. **Authentication settings** (Authentication → Providers / Settings):
   * **Disable public sign-ups** ("Allow new users to sign up" = off; check with `GET https://<ref>.supabase.co/auth/v1/settings` → `"disable_signup": true`). Admins are provisioned by script only. Done for the production project on 2026-12-15 (also minimum password length 12). Even if someone signs up, they get no access, because every API call requires an active `admin_profiles` row.
   * Keep **Email** provider enabled (password sign-in).
   * **URL configuration:** Site URL = your production URL. Add `https://<your-site>/admin/reset-password/` to the redirect URLs.
   * Recommended: set the minimum password length to 12 or more, and enable leaked-password protection if your plan offers it.
   * Recommended: configure custom SMTP for Supabase Auth emails (password resets). Resend's SMTP works for this.
5. Copy **Project URL**, **anon key** and **service_role key** (Project Settings → API). Keep the service-role key secret.

## 2. Resend (email) and domain verification

1. Create an API key with "Sending access".
2. **Verify the sending domain** before production. Resend will not deliver from an unverified domain.
   1. Resend → **Domains** → **Add domain**. Use a domain or subdomain the department controls, e.g. `mail.example.edu.pk`. A subdomain keeps the main domain's email reputation separate.
   2. Resend shows DNS records: **SPF** (TXT/MX on a `send` subdomain), **DKIM** (TXT `resend._domainkey`) and optionally **DMARC** (TXT `_dmarc`).
   3. Ask whoever manages the domain's DNS (for `nmu.edu.pk`, the university IT team) to add these records exactly as shown.
   4. Click **Verify** in Resend. DNS can take minutes to 48 hours.
   5. Recommended: add a DMARC record such as `v=DMARC1; p=none; rua=mailto:<dmarc-reports-address>`, then tighten it later.
3. Set `EMAIL_FROM` to an address on the verified domain, e.g. `registrations@mail.example.edu.pk`. The display name "Ophthalmic Wet Lab Registration Team" is added automatically.
4. Until the domain is verified, registrations still work, but emails fail and stay in the outbox. Admins can retry them once email is configured, and acknowledgements and admin notifications are retried automatically every 15 minutes for 3 days.

## 3. Netlify environment variables

In Netlify → Site configuration → Environment variables, add the variables listed in `.env.example`:

| Variable | Scope | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | Builds + Functions | `https://<ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | Functions | Public key (admin sign-in) |
| `SUPABASE_SERVICE_ROLE_KEY` | Functions | **Secret.** Mark as secret. |
| `EMAIL_MODE` | Functions | **Must be `resend`** in production. Unset/invalid = no email is sent (fail closed). `mock` is refused in the production context. |
| `RESEND_API_KEY` | Functions | **Secret** |
| `EMAIL_FROM` | Functions | Verified-domain address |
| `EMAIL_REPLY_TO` | Functions | Optional |
| `ADMIN_NOTIFICATION_EMAIL` | Functions | Optional, **no default**. Comma-separated list allowed. Admin → Settings → Notifications overrides it. If neither is set, new-registration alerts are not sent (the applicant's acknowledgement still is) and System status shows a warning. Never a test inbox in production. |
| `CNIC_ENCRYPTION_KEY` | Functions | **Secret.** 32 random bytes, base64. Encrypts CNIC / national ID numbers |
| `PMDC_ENCRYPTION_KEY` | Functions | **Secret.** A *different* 32-byte key. Encrypts PMDC numbers. **Required in production** |
| `CNIC_LOOKUP_HMAC_KEY` | Functions | **Secret.** A third, different 32-byte key (duplicate-detection hashes) |
| `CNIC_ENCRYPTION_KEY_PREVIOUS`, `PMDC_ENCRYPTION_KEY_PREVIOUS` | Functions | Only during a key rotation (decrypt-only) |
| `APP_BASE_URL` | Functions | e.g. `https://<site>.netlify.app` (no trailing slash) |

Generate each key with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```
Keys must be 32 bytes (base64 44 chars, or 64 hex chars); anything else, an all-zero key, or two identical keys is refused at start-up, and in the production context every API call returns 503 until fixed (Admin → Settings → System status lists the problem, never the values). Production and testing use **separate key sets**.

On Netlify's **Free plan** secret variables and per-context/per-scope values are refused: run the script with `--free-plan` (ordinary variables for all contexts), and turn off branch deploys and deploy previews so only production builds see the keys.

`scripts/production/configure-netlify-env.mjs` sets all of the above (except `RESEND_API_KEY`) on the Netlify site from the local production secrets file and the Supabase CLI, validating them exactly as the server will and printing no values. Dry run by default; `--apply` to write.

**Back up `CNIC_ENCRYPTION_KEY`, `PMDC_ENCRYPTION_KEY` and `CNIC_LOOKUP_HMAC_KEY` securely** (e.g. in the department's password manager). If the encryption key is lost, stored CNIC/PMDC numbers cannot be decrypted. Never put keys in the database, in Git, or in email.

Also update `site.url` in `src/data/siteConfig.js` to the production URL. It drives the canonical URL, sitemap and robots.txt.

## 4. Provision administrators

There is no public admin registration. An authorised person runs (`npm run create-admin` reads `.env`; variables set in the shell take priority):

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... APP_BASE_URL=https://<site> EMAIL_MODE=resend \
  npm run create-admin -- --email someone@nmu.edu.pk --name "Dr Full Name" --invite
```
* The script first checks the database (migration 5 applied, service-role key accepted, name/email/role valid). Only then does it create or change the Auth user, so a failed run leaves no half-created account.
* `--invite` emails a Supabase invitation link, and the admin sets their own password at `/admin/reset-password/`. It is refused unless `EMAIL_MODE=resend` (or `--allow-auth-email`), because Supabase sends that email itself.
* Without `--invite`, a temporary password is printed **once, to the terminal only**. Share it securely, and have the admin change it with "Forgot password".
* If the Auth user already exists (for example, an earlier run failed after creating it), the script links the profile and leaves the password unchanged. Add `--reset-password` to set a new temporary password for that user; it is printed once and no email is sent. The password is only changed after the database check passes.
* Only the `ADMIN` role exists (`--role ADMIN`). The database rejects any other role.
* To revoke access: `npm run create-admin -- --email someone@nmu.edu.pk --deactivate`. Access stops on the next request.
* Every provisioning change is recorded in the admin activity log (Admin → Settings → "Recent administrator activity") as "ADMIN_PROVISIONED", "ADMIN_PROFILE_UPDATED" or "ADMIN_DEACTIVATED".

## 5. Deploy

1. Run `npm test` and `npm run build` locally. Both must pass.
   Confirm Netlify has **`EMAIL_MODE=resend`** for the production context. Without it, no email is sent, and the admin dashboard shows a red "Email delivery is disabled" banner.
2. After review and approval, commit and push. Netlify builds the static site and deploys the functions from `netlify/functions/`.
3. Smoke test in production:
   * `/` loads. The new "Workshop Registration" section shows live seats.
   * `/registration/` shows the 3 workshops with correct capacities.
   * `/api/get-workshop-availability` returns JSON with aggregate figures only.
   * `/admin/` redirects to `/admin/login/`. Sign in as an admin, and confirm the dashboard loads **with no email-mode banner** (no banner = real delivery).
   * Submit a test registration (use your own email). Check that the acknowledgement and the admin notification both arrive.
   * Approve it, edit and send the confirmation, then cancel it so the seat is released.
   * Check that `/sitemap-index.xml` has no `/admin` URLs, and that `/robots.txt` disallows `/admin/`.
4. Scheduled functions (`process-email-queue`, `purge-expired-data`) appear under Netlify → Functions after deploy.

## 6. Local development

* `npm run dev` serves the static pages only. The API is not available there.
* For the full stack, copy `.env.example` to `.env`, point it at a **non-production** Supabase project or a local `supabase start`, and run `npx netlify-cli dev`. This serves the pages, the functions and the legacy `/admin/registrations/<id>` rewrite. Application detail links use `/admin/registrations/view/?id=<id>`, which needs no rewrite.

### 6.1 Testing without sending email (`EMAIL_MODE=mock`)

With `EMAIL_MODE=mock` every email the portal sends (acknowledgement, admin notification, duplicate notice, confirmation, waitlist, promotion, rejection, cancellation, custom, scheduled retries) runs through the normal workflow, but the final step writes it to `.mail-outbox/` instead of calling Resend. The email log records it as **sent** with a `mock_…` id, so approvals, waitlists and the duplicate-send protection behave exactly as in production.

* The mock mailer contains no network code; the Resend client is not created. A real `RESEND_API_KEY` in `.env` is ignored.
* The admin dashboard shows a blue **Mock email mode** banner, and the email history shows **Sent (mock, not delivered)**.
* Captured files are scrubbed of CNIC-like numbers and configured secrets (templates never contain CNIC/PMDC anyway). Use synthetic participants with `@example.org` addresses.
* `.mail-outbox/` is git-ignored and is not part of the build (`dist/`) or the function bundles.
* `EMAIL_MODE=mock` is refused when `CONTEXT=production` (the API answers 503 "not configured").

Inspect captured emails:
```bash
npm run mail:outbox              # list (newest first)
npm run mail:outbox -- --show 1  # print one email
npm run mail:outbox -- --clear   # delete all captured emails
```
Each email is stored as `.json`, `.txt` and `.html`; open the `.html` file in a browser to see the formatted version.

**Supabase Auth emails are not covered.** Supabase sends password-reset and invitation emails itself, using the dev project's Auth email settings. In mock mode:
* "Forgot password" is hidden on `/admin/login`.
* `npm run create-admin -- … --invite` is refused. Create dev admins without `--invite` (a temporary password is printed once). Add `--allow-auth-email` only if the dev project's Auth SMTP sends to a sandbox inbox.
* Do not use "Send invitation"/"Reset password" from the Supabase dashboard for real addresses.
* Tests: `npm test` (PGlite runs the real migrations in memory, so no database is needed). For the true multi-connection concurrency test against a local Supabase:
  ```bash
  supabase start
  DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:concurrency
  ```

## 7. Operations

* **Change capacity / open or close workshops:** Admin → Workshops. Capacity cannot go below the current approved count.
* **Email templates, reference prefixes, eligibility (PMDC pattern, foreign IDs), duplicate policy, retention, notification recipients:** Admin → Settings.
* **Failed emails** are listed on the dashboard. Open the registration and use "Edit & retry".
* **Backups:** enable Supabase backups / PITR suitable for your plan. Backups contain encrypted CNIC/PMDC values, which stay unreadable without the key.
* **Key rotation:**
  1. Set the new key as `CNIC_ENCRYPTION_KEY` (or `PMDC_ENCRYPTION_KEY`) and the old one as `CNIC_ENCRYPTION_KEY_PREVIOUS` (or `PMDC_ENCRYPTION_KEY_PREVIOUS`). New and edited records use the new key; old ones still decrypt.
  2. Re-save affected records, or run a one-off re-encryption script (not included).
  3. Remove the previous key only once nothing uses it.
* **Moving an existing single-key database to separate keys** (e.g. the testing project, whose PMDC values were encrypted with the CNIC key): set `PMDC_ENCRYPTION_KEY` to a new key and `PMDC_ENCRYPTION_KEY_PREVIOUS` to the current CNIC key. Outside production, if `PMDC_ENCRYPTION_KEY` is empty, PMDC uses the CNIC key (legacy mode); production refuses this.

  Do **not** rotate `CNIC_LOOKUP_HMAC_KEY` without recomputing all lookup hashes.

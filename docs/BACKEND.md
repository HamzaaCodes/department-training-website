# Backend after removal of the registration portal and admin panel

The website's online workshop registration portal (`/registration/`) and admin
panel (`/admin/`) were removed in December 2026. The public site is now fully
static. Its only registration call-to-action is the **Register** button (see
README §3.1). The previous docs (architecture, deployment, security, production
checklist) are in Git history before this change.

## What was removed

* Pages: `/registration/`, `/registration/success/`, every page under `/admin/`.
* Frontend: registration form, live seat availability, admin dashboard
  scripts and styles, admin layout.
* HTTP API (Netlify Functions under `/api/`): `submit-registration`,
  `get-workshop-availability`, `get-registration-details`, `admin-config`
  and every `admin-*` endpoint.
* Server handlers for those endpoints, and `scripts/create-admin.mjs` and
  `scripts/production/send-test-emails.mjs`.

`netlify.toml` returns the 404 page for `/admin`, `/admin/*` and `/api/*`, and
sends `/registration*` and `/register*` to the home page.

## What deliberately remains, and why

| Kept | Why |
| --- | --- |
| `netlify/functions/purge-expired-data.mjs` (daily) | Keeps applying the retention policy to applications already stored in the database (deleted 730 days after submission unless still PENDING/WAITLISTED; admin activity logs after 1095 days; hashed rate-limit rows after 24 hours). Removing it would keep personal data indefinitely. |
| `netlify/functions/process-email-queue.mjs` (every 15 min) | Retries system emails that were already queued. Nothing new is queued now, so it is idle. |
| `server/` (`handlers/scheduled.mjs`, `lib/`) | Code used by the two scheduled functions. |
| `supabase/migrations/` | Database history. Never delete or edit applied migrations. |
| Supabase project, tables, RLS policies, grants, Auth users | **Not changed.** Data and protections are intact. Changing them needs a separate, deliberate decision. |
| Netlify environment variables | **Not changed.** The scheduled functions need `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and the encryption keys. `SUPABASE_ANON_KEY` is no longer used by anything. |

None of these are reachable from the website: the scheduled functions have no
URL, and the service-role key is used only on the server.

## Open decisions for the department (not done automatically)

1. **Applications still PENDING or WAITLISTED** are never purged by the
   retention policy. With no admin panel they can no longer be processed. If
   any exist, decide whether to export them for manual handling and/or delete
   them (an authorised database administrator, in the Supabase SQL editor).
2. **Admin accounts** (`auth.users` + `admin_profiles`) still exist in Supabase
   but have no interface. They can be disabled or deleted in Supabase → Authentication.
3. **Full decommissioning** (once no stored data needs to be kept): delete the
   two scheduled functions, `server/`, the related tests and environment variables,
   then delete or pause the Supabase project. Keep a backup first if records must be retained.
4. `SUPABASE_ANON_KEY` can be removed from the Netlify environment variables.

## Tests

`npm test` covers the scheduled jobs (`tests/functions/scheduled.test.mjs`), the
database migrations (PGlite), the email/encryption libraries, the Google Form
URL validation, and a real `astro build` of the site with no form, an approved
form and an unapproved URL (`tests/site/build-output.test.mjs`).

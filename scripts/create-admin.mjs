#!/usr/bin/env node
/**
 * Provision an administrator (there is NO public admin sign-up).
 *
 * Usage (run locally by an authorised person; needs the service-role key).
 * `npm run create-admin` loads .env automatically:
 *
 *   npm run create-admin -- --email admin@example.org --name "Dr Full Name" [options]
 *
 *   (no option)       Create the Auth user with a temporary password, printed
 *                     ONCE. If the Auth user already exists, only link the
 *                     profile (password unchanged).
 *   --reset-password  The Auth user already exists (e.g. an earlier run stopped
 *                     half-way): set a NEW temporary password, printed once.
 *                     Sends no email.
 *   --invite          Send a Supabase invitation email instead (the admin sets
 *                     their own password). Refused unless EMAIL_MODE=resend or
 *                     --allow-auth-email is given: invitations are real emails
 *                     sent by Supabase Auth, NOT controlled by EMAIL_MODE.
 *   --deactivate      Deactivate an existing admin profile (keeps history).
 *   --role ADMIN      Role (only ADMIN exists today).
 *
 * Requires migration supabase/migrations/20261215000500_admin_provisioning.sql.
 * The database is checked BEFORE any Auth user is created or changed.
 *
 * The script reads variables from the environment only. It never writes
 * secrets to disk or logs them; the temporary password goes to this terminal only.
 */
import { createClient } from "@supabase/supabase-js";
import { parseArgs, runCreateAdmin, ProvisioningError } from "./lib/create-admin-core.mjs";

const opts = parseArgs(process.argv.slice(2));

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment (or .env).");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const auth = {
  async findUserByEmail(target) {
    for (let page = 1; page < 50; page += 1) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw new ProvisioningError(`Could not list Auth users: ${error.message}`);
      const found = data.users.find((u) => (u.email || "").toLowerCase() === target);
      if (found) return { id: found.id, email: found.email };
      if (data.users.length < 200) return null;
    }
    return null;
  },
  async createUser({ email, password }) {
    const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw new ProvisioningError(`Could not create the Auth user: ${error.message}`);
    return { id: data.user.id };
  },
  async inviteUser(email, redirectTo) {
    const { data, error } = await supabase.auth.admin.inviteUserByEmail(email, { redirectTo });
    if (error) throw new ProvisioningError(`Could not send the invitation: ${error.message}`);
    return { id: data.user.id };
  },
  async setPassword(userId, password) {
    const { error } = await supabase.auth.admin.updateUserById(userId, { password });
    if (error) throw new ProvisioningError(`Could not reset the password: ${error.message}`);
  },
};

try {
  const result = await runCreateAdmin(opts, {
    rpc: (name, args) => supabase.rpc(name, args),
    auth,
    emailMode: process.env.EMAIL_MODE,
    baseUrl: (process.env.APP_BASE_URL || "").replace(/\/+$/, ""),
    out: (line) => console.log(line),
  });
  if (result.temporaryPassword) {
    // Terminal only, once. Not logged anywhere else.
    console.log("\nTemporary password (shown once; store it securely and change it after first sign-in):");
    console.log(result.temporaryPassword);
  }
} catch (err) {
  console.error(`Failed: ${err instanceof ProvisioningError ? err.message : `unexpected error (${err?.name || "Error"})`}`);
  process.exit(err instanceof ProvisioningError ? err.exitCode : 1);
}

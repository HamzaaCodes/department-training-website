/**
 * Administrator provisioning logic used by scripts/create-admin.mjs.
 * Kept free of Supabase client code so it can be tested with fakes.
 *
 * Order of operations (no partial accounts):
 *   1. validate the arguments locally;
 *   2. readiness check in the database (dry run of admin_provision_profile):
 *      the migration is applied, the key may execute it, inputs are valid;
 *   3. only then create / invite the Auth user, or reset its password;
 *   4. create or update the profile through admin_provision_profile.
 * The profile is never written directly; service_role has no table access.
 *
 * Secrets: nothing here logs keys. A temporary password is returned to the
 * caller, which prints it once to the terminal.
 */
import { randomBytes } from "node:crypto";

export const PROVISIONING_MIGRATION = "20261215000500_admin_provisioning.sql";
export const ALLOWED_ROLES = ["ADMIN"];
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export class ProvisioningError extends Error {
  constructor(message, { exitCode = 1, code } = {}) {
    super(message);
    this.exitCode = exitCode;
    this.code = code;
  }
}

export function parseArgs(argv) {
  const has = (n) => argv.includes(`--${n}`);
  const value = (n) => {
    const i = argv.indexOf(`--${n}`);
    if (i === -1) return undefined;
    const v = argv[i + 1];
    return v && !v.startsWith("--") ? v : undefined;
  };
  return {
    email: String(value("email") || "").trim().toLowerCase(),
    name: String(value("name") || "").trim(),
    role: String(value("role") || "ADMIN").trim().toUpperCase(),
    invite: has("invite"),
    deactivate: has("deactivate"),
    resetPassword: has("reset-password"),
    allowAuthEmail: has("allow-auth-email"),
  };
}

export function generateTemporaryPassword() {
  return randomBytes(18).toString("base64url");
}

const DB_MESSAGES = {
  INVALID_FULL_NAME: "The name is invalid (1–200 characters, no control characters).",
  INVALID_EMAIL: "The email address is invalid.",
  INVALID_ROLE: `The role is not allowed. Allowed roles: ${ALLOWED_ROLES.join(", ")}.`,
  INVALID_AUTH_USER: "No Auth user id was given.",
  AUTH_USER_NOT_FOUND: "The Auth user does not exist.",
  EMAIL_MISMATCH: "The email does not match the Auth user's email.",
  EMAIL_IN_USE: "This email is already linked to a different administrator account.",
  INVALID_ACTIVE_FLAG: "Invalid active flag.",
};

/** Turn a PostgREST / Postgres error into a clear, secret-free message. */
export function describeRpcError(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  if (code === "PGRST202" || /could not find the function/i.test(msg) || /function .* does not exist/i.test(msg)) {
    return new ProvisioningError(
      `The database is not ready: apply the migration supabase/migrations/${PROVISIONING_MIGRATION} first. No account was created.`,
      { code: "NOT_READY" }
    );
  }
  if (!code && /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network/i.test(msg)) {
    return new ProvisioningError("Could not reach Supabase. Check SUPABASE_URL and your connection. No account was created.", { code: "NETWORK" });
  }
  if (code === "42501" || /permission denied/i.test(msg)) {
    return new ProvisioningError(
      "Permission denied when calling the provisioning function. Check that SUPABASE_SERVICE_ROLE_KEY is the project's service_role (secret) key. No account was created.",
      { code: "PERMISSION_DENIED" }
    );
  }
  if (DB_MESSAGES[msg]) return new ProvisioningError(DB_MESSAGES[msg], { code: msg });
  return new ProvisioningError(`Database error (${code || "unknown"}).`, { code: code || "DB_ERROR" });
}

async function callRpc(rpc, name, args) {
  let res;
  try {
    res = await rpc(name, args);
  } catch (err) {
    throw new ProvisioningError(`Could not reach Supabase (${err?.cause?.code || err?.name || "network error"}).`, { code: "NETWORK" });
  }
  if (res?.error) throw describeRpcError(res.error);
  return res.data;
}

/**
 * @param {ReturnType<typeof parseArgs>} opts
 * @param {{
 *   rpc: (name: string, args: object) => Promise<{data:any, error:any}>,
 *   auth: {
 *     findUserByEmail(email): Promise<{id:string,email:string}|null>,
 *     createUser({email, password}): Promise<{id:string}>,
 *     inviteUser(email, redirectTo): Promise<{id:string}>,
 *     setPassword(userId, password): Promise<void>,
 *   },
 *   emailMode?: string, baseUrl?: string,
 *   out?: (line: string) => void,
 *   newPassword?: () => string,
 * }} io
 * @returns {Promise<{ action: string, profile?: object, temporaryPassword?: string }>}
 */
export async function runCreateAdmin(opts, io) {
  const out = io.out || (() => {});
  const newPassword = io.newPassword || generateTemporaryPassword;
  const emailMode = String(io.emailMode || "").trim().toLowerCase();

  // ---- 1. local validation (no network) ------------------------------------
  if (!EMAIL_RE.test(opts.email)) throw new ProvisioningError("Provide --email with a valid address.");
  if (opts.invite && opts.resetPassword) throw new ProvisioningError("Use either --invite or --reset-password, not both.");
  if (opts.deactivate && (opts.invite || opts.resetPassword)) throw new ProvisioningError("--deactivate cannot be combined with --invite or --reset-password.");
  if (opts.invite && emailMode !== "resend" && !opts.allowAuthEmail) {
    throw new ProvisioningError(
      `Refusing --invite: EMAIL_MODE is "${emailMode || "not set"}". Invitations are real emails sent by Supabase Auth.\n` +
        "For local testing, omit --invite (a temporary password is printed), or add --allow-auth-email if the\n" +
        "Supabase project's Auth emails go to a safe sandbox inbox.",
      { exitCode: 2, code: "INVITE_REFUSED" }
    );
  }

  if (opts.deactivate) {
    const res = await callRpc(io.rpc, "admin_set_profile_active", { p_email: opts.email, p_active: false });
    out(res.found ? `Deactivated admin ${opts.email}.` : `No admin profile found for ${opts.email}.`);
    return { action: res.found ? "deactivated" : "not_found" };
  }

  if (!opts.name) throw new ProvisioningError('Provide --name "Full Name".');
  if (!ALLOWED_ROLES.includes(opts.role)) throw new ProvisioningError(DB_MESSAGES.INVALID_ROLE);

  // ---- 2. database readiness (validates inputs; writes nothing) -------------
  const dry = (authUserId) =>
    callRpc(io.rpc, "admin_provision_profile", {
      p_auth_user_id: authUserId,
      p_full_name: opts.name,
      p_email: opts.email,
      p_role: opts.role,
      p_dry_run: true,
    });
  await dry(null);

  let user = await io.auth.findUserByEmail(opts.email);
  if (user) await dry(user.id); // e.g. EMAIL_IN_USE: fail before touching the password

  // ---- 3. Auth user ----------------------------------------------------------
  let temporaryPassword;
  let action;
  if (!user) {
    if (opts.invite) {
      user = await io.auth.inviteUser(opts.email, io.baseUrl ? `${io.baseUrl}/admin/reset-password` : undefined);
      out(`Invitation email sent to ${opts.email}.`);
      action = "invited";
    } else {
      temporaryPassword = newPassword();
      user = await io.auth.createUser({ email: opts.email, password: temporaryPassword });
      action = "created";
    }
  } else if (opts.resetPassword) {
    temporaryPassword = newPassword();
    await io.auth.setPassword(user.id, temporaryPassword);
    out(`Auth user for ${opts.email} already exists; its password was reset.`);
    action = "password_reset";
  } else {
    out(`Auth user for ${opts.email} already exists; linking admin profile (password unchanged; add --reset-password if it is unknown).`);
    action = "linked";
  }

  // ---- 4. profile ------------------------------------------------------------
  let profile;
  try {
    profile = await callRpc(io.rpc, "admin_provision_profile", {
      p_auth_user_id: user.id,
      p_full_name: opts.name,
      p_email: opts.email,
      p_role: opts.role,
      p_dry_run: false,
    });
  } catch (err) {
    // Never print the password of an account that is not usable as an admin.
    throw new ProvisioningError(
      `${err.message}\nThe Auth user exists but the admin profile was not saved. Fix the problem, then run again with --reset-password.`,
      { code: err.code }
    );
  }

  out(`Admin profile ${profile.created ? "created" : "updated"} for ${opts.email} (role ${profile.role}, active).`);
  return { action, profile, temporaryPassword };
}

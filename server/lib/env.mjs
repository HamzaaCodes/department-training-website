/**
 * Server configuration from environment variables (Netlify → Site settings →
 * Environment variables). Secrets are read here only; never log this object.
 */
import { parseKey } from "./crypto.mjs";

export const DEFAULT_SENDER_NAME = "Ophthalmic Wet Lab Registration Team";

function list(value) {
  return String(value || "")
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const EMAIL_MODES = ["resend", "mock"];

/** "resend" | "mock" | "disabled" (unset or invalid → disabled: fail closed). */
export function parseEmailMode(value) {
  const v = String(value ?? "").trim().toLowerCase();
  return EMAIL_MODES.includes(v) ? v : "disabled";
}

export function readEnv(source = process.env) {
  const env = {
    supabaseUrl: source.SUPABASE_URL || "",
    supabaseAnonKey: source.SUPABASE_ANON_KEY || "",
    supabaseServiceRoleKey: source.SUPABASE_SERVICE_ROLE_KEY || "",
    resendApiKey: source.RESEND_API_KEY || "",
    emailFrom: source.EMAIL_FROM || "",
    emailReplyTo: source.EMAIL_REPLY_TO || "",
    // No built-in default: alerts go only to explicitly configured addresses
    // (this variable, or Admin → Settings, which takes precedence).
    adminNotificationEmails: list(source.ADMIN_NOTIFICATION_EMAIL),
    appBaseUrl: (source.APP_BASE_URL || source.URL || "").replace(/\/+$/, ""),
    // Email delivery mode: "resend" (real delivery) or "mock" (local capture).
    // Anything else, including unset, means "disabled": nothing is sent.
    emailMode: parseEmailMode(source.EMAIL_MODE),
    emailModeRaw: source.EMAIL_MODE === undefined ? "" : String(source.EMAIL_MODE),
    emailMockDir: source.EMAIL_MOCK_DIR || ".mail-outbox",
    // Netlify sets CONTEXT to production / deploy-preview / branch-deploy / dev.
    deployContext: source.CONTEXT || "",
    // Field encryption keys (AES-256-GCM). CNIC and PMDC use SEPARATE keys.
    // *_PREVIOUS keys are only used to decrypt during a key rotation.
    _cnicKey: source.CNIC_ENCRYPTION_KEY,
    _cnicKeyPrevious: source.CNIC_ENCRYPTION_KEY_PREVIOUS,
    _pmdcKey: source.PMDC_ENCRYPTION_KEY,
    _pmdcKeyPrevious: source.PMDC_ENCRYPTION_KEY_PREVIOUS,
    // Keyed lookup hashes (duplicate detection) and rate-limit buckets.
    _hmacKey: source.CNIC_LOOKUP_HMAC_KEY,
  };
  return env;
}

const KEY_VARS = {
  cnic: { current: ["_cnicKey", "CNIC_ENCRYPTION_KEY"], previous: ["_cnicKeyPrevious", "CNIC_ENCRYPTION_KEY_PREVIOUS"] },
  pmdc: { current: ["_pmdcKey", "PMDC_ENCRYPTION_KEY"], previous: ["_pmdcKeyPrevious", "PMDC_ENCRYPTION_KEY_PREVIOUS"] },
};

/**
 * True when PMDC_ENCRYPTION_KEY is not set and PMDC numbers are encrypted with
 * the CNIC key (the original single-key design). Allowed only OUTSIDE the
 * production context, so existing testing data keeps working; production
 * requires a separate PMDC key (see readiness.mjs).
 */
export function pmdcUsesLegacyCnicKey(env) {
  return !String(env._pmdcKey || "").trim();
}

/**
 * Keys for one field: { current, all } where `current` encrypts and `all`
 * (current first, then the previous key) decrypts. Throws a clear,
 * value-free error if misconfigured.
 */
export function encryptionKeys(env, field) {
  if (field !== "cnic" && field !== "pmdc") throw new Error("encryptionKeys(env, field): field must be 'cnic' or 'pmdc'");
  if (field === "pmdc" && pmdcUsesLegacyCnicKey(env)) {
    if (env.deployContext === "production") throw new Error("PMDC_ENCRYPTION_KEY is not configured");
    return encryptionKeys(env, "cnic");
  }
  const vars = KEY_VARS[field];
  const current = parseKey(env[vars.current[0]], vars.current[1]);
  const previous = env[vars.previous[0]] ? parseKey(env[vars.previous[0]], vars.previous[1]) : null;
  if (field === "pmdc" && current.equals(parseKey(env._cnicKey, "CNIC_ENCRYPTION_KEY"))) {
    throw new Error("PMDC_ENCRYPTION_KEY must be different from CNIC_ENCRYPTION_KEY");
  }
  return { current, all: previous ? [current, previous] : [current] };
}

/**
 * Value-free validation of all key variables. Returns a list of problems.
 * `{ production: true }` additionally requires a separate PMDC key.
 */
export function keyConfigErrors(env, { production = false } = {}) {
  const errors = [];
  const parsed = {};
  const check = (prop, name, required) => {
    const raw = env[prop];
    if (!raw || !String(raw).trim()) {
      if (required) errors.push(`${name} is not configured.`);
      return;
    }
    try {
      parsed[name] = parseKey(raw, name);
    } catch (err) {
      errors.push(`${err.message}.`);
    }
  };
  check("_cnicKey", "CNIC_ENCRYPTION_KEY", true);
  check("_cnicKeyPrevious", "CNIC_ENCRYPTION_KEY_PREVIOUS", false);
  check("_pmdcKey", "PMDC_ENCRYPTION_KEY", production);
  check("_pmdcKeyPrevious", "PMDC_ENCRYPTION_KEY_PREVIOUS", false);
  check("_hmacKey", "CNIC_LOOKUP_HMAC_KEY", true);
  const distinct = [["CNIC_ENCRYPTION_KEY", "PMDC_ENCRYPTION_KEY"], ["CNIC_ENCRYPTION_KEY", "CNIC_LOOKUP_HMAC_KEY"], ["PMDC_ENCRYPTION_KEY", "CNIC_LOOKUP_HMAC_KEY"]];
  for (const [a, b] of distinct) {
    if (parsed[a] && parsed[b] && parsed[a].equals(parsed[b])) errors.push(`${a} and ${b} must be different keys.`);
  }
  if (env._pmdcKeyPrevious && !env._pmdcKey) errors.push("PMDC_ENCRYPTION_KEY_PREVIOUS is set but PMDC_ENCRYPTION_KEY is not.");
  return errors;
}

export function hmacKey(env) {
  return parseKey(env._hmacKey, "CNIC_LOOKUP_HMAC_KEY");
}

export function senderAddress(env) {
  const from = (env.emailFrom || "").trim();
  if (!from) return "";
  return from.includes("<") ? from : `${DEFAULT_SENDER_NAME} <${from}>`;
}

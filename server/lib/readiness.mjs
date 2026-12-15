/**
 * Production readiness of the server configuration.
 *
 *   productionConfigErrors(env) → hard errors that stop the API in Netlify's
 *     production context (503 "not configured"), so a misconfigured deploy
 *     can never send localhost links, use the testing database, or notify a
 *     test inbox.
 *   readinessReport(env, mailerMode) → non-secret checklist for the admin
 *     "System status" card. Never includes keys or other secrets.
 */
import { senderAddress, keyConfigErrors, pmdcUsesLegacyCnicKey } from "./env.mjs";

// The TESTING Supabase project. Production must use its own project.
export const TESTING_SUPABASE_PROJECT_REF = "ubnhadwbohevigjwnuse";

const PLACEHOLDER = /your-verified-domain\.example|replace[_-]?with|re_replace|\[.*\]/i;
const TEST_ADDRESS = /@(example\.(org|com|net)|test|localhost|invalid)\b|^synthetic\./i;
const EMAIL_RE = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/;

export function supabaseProjectRef(url) {
  return (String(url || "").match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/) || [])[1] || null;
}

/** Address part of "Name <addr>" or a bare address. */
export function addressOf(from) {
  const v = String(from || "").trim();
  const m = v.match(/<([^>]+)>\s*$/);
  return (m ? m[1] : v).trim();
}

function isHttpsPublicUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u.hostname);
  } catch {
    return false;
  }
}

/** Errors that must block the production context. */
export function productionConfigErrors(env) {
  const errors = [];
  if (!isHttpsPublicUrl(env.appBaseUrl)) errors.push("APP_BASE_URL (or Netlify URL) must be the public https:// address, not localhost.");
  if (supabaseProjectRef(env.supabaseUrl) === TESTING_SUPABASE_PROJECT_REF) errors.push("SUPABASE_URL points to the TESTING project. Production needs its own Supabase project.");
  if (env.adminNotificationEmails.some((e) => TEST_ADDRESS.test(e) || PLACEHOLDER.test(e))) errors.push("ADMIN_NOTIFICATION_EMAIL contains a test or placeholder address.");
  // CNIC, PMDC and lookup keys: all present, valid and distinct.
  errors.push(...keyConfigErrors(env, { production: true }));
  return errors;
}

/** Errors in a resend-mode email configuration (any context). */
export function resendConfigErrors(env) {
  const errors = [];
  if (!env.resendApiKey || PLACEHOLDER.test(env.resendApiKey) || !/^re_[A-Za-z0-9_]+$/.test(env.resendApiKey)) {
    errors.push("RESEND_API_KEY is missing or still a placeholder.");
  }
  const from = addressOf(env.emailFrom);
  if (!from || !EMAIL_RE.test(from) || PLACEHOLDER.test(env.emailFrom)) {
    errors.push("EMAIL_FROM must be an address on a domain verified in Resend (it is missing or a placeholder).");
  }
  if (env.emailReplyTo && !EMAIL_RE.test(addressOf(env.emailReplyTo))) errors.push("EMAIL_REPLY_TO is not a valid address.");
  return errors;
}

/** Email settings that are deliberately left unset until the department confirms them. */
export const EMAIL_SETTINGS = ["EMAIL_MODE", "EMAIL_FROM", "EMAIL_REPLY_TO", "ADMIN_NOTIFICATION_EMAIL", "RESEND_API_KEY"];

/**
 * "pending"   nothing email-related is configured yet: emails are not sent (fail
 *             closed) and the rest of the system works normally.
 * "invalid"   EMAIL_MODE has an unrecognised value (also fails closed).
 * "mock"      local capture only.  "configured"  real delivery via Resend.
 */
export function emailSetupState(env, mailerMode) {
  if (mailerMode === "resend") return "configured";
  if (mailerMode === "mock") return "mock";
  return env.emailModeRaw ? "invalid" : "pending";
}

/** Non-secret checklist for administrators. */
export function readinessReport(env, mailerMode, { notificationRecipients } = {}) {
  const context = env.deployContext || "local";
  const production = env.deployContext === "production";
  const ref = supabaseProjectRef(env.supabaseUrl);
  const recipients = notificationRecipients || env.adminNotificationEmails;
  const emailSetup = emailSetupState(env, mailerMode);
  const pending = emailSetup === "pending";
  const checks = [];
  const add = (id, label, ok, detail, { warn = false, pend = false } = {}) =>
    checks.push({ id, label, status: ok ? "ok" : pend ? "pending" : warn ? "warning" : "error", detail });

  add("context", "Deployment context", true, production ? "Production" : context === "local" ? "Local / not on Netlify" : context);
  add(
    "database",
    "Database (Supabase project)",
    !!ref && ref !== TESTING_SUPABASE_PROJECT_REF,
    ref === TESTING_SUPABASE_PROJECT_REF ? `Testing project (${ref})` : ref ? `Project ${ref}` : "Custom / local URL",
    { warn: !production }
  );
  add("app_url", "Public site address used in emails", isHttpsPublicUrl(env.appBaseUrl), env.appBaseUrl || "not set", { warn: !production });
  add(
    "email_mode",
    "Email delivery",
    mailerMode === "resend",
    mailerMode === "resend"
      ? "Real delivery via Resend"
      : mailerMode === "mock"
        ? "Mock: saved locally, not delivered"
        : pending
          ? "Setup pending: no emails are sent. Registrations are still accepted; each email is kept as \"Not sent\" on its registration and can be sent once email is configured."
          : `Disabled: EMAIL_MODE has an unrecognised value (expected "resend"). No emails are sent.`,
    { warn: !production, pend: pending }
  );
  const resendErrors = mailerMode === "resend" ? resendConfigErrors(env) : [];
  add("sender", "Sender address", !!senderAddress(env) && !PLACEHOLDER.test(env.emailFrom) && !resendErrors.some((e) => e.startsWith("EMAIL_FROM")), senderAddress(env) || (pending ? "Setup pending (EMAIL_FROM)" : "not set"), { warn: mailerMode !== "resend", pend: pending && !env.emailFrom });
  add("reply_to", "Reply-to address", !!env.emailReplyTo, env.emailReplyTo || (pending ? "Setup pending (EMAIL_REPLY_TO)" : "not set: replies go to the sender address"), { warn: true, pend: pending });
  const testRecipient = recipients.some((e) => TEST_ADDRESS.test(e) || PLACEHOLDER.test(e));
  add(
    "notifications",
    "Admin notification recipients",
    recipients.length > 0 && !testRecipient,
    recipients.length
      ? recipients.join(", ")
      : pending
        ? "Setup pending (ADMIN_NOTIFICATION_EMAIL, or Settings → Notifications): new-registration alerts are not sent."
        : "None configured: new-registration alerts are not sent. Set it in Settings below (Notifications) or ADMIN_NOTIFICATION_EMAIL.",
    { warn: !testRecipient || !production, pend: pending && !testRecipient }
  );
  const keyErrors = keyConfigErrors(env, { production: true });
  const named = (n) => keyErrors.filter((e) => e.includes(n));
  add("encryption", "CNIC encryption key", named("CNIC_ENCRYPTION_KEY").length === 0, named("CNIC_ENCRYPTION_KEY").join(" ") || "Configured");
  add(
    "encryption_pmdc",
    "PMDC encryption key (separate)",
    named("PMDC_ENCRYPTION_KEY").length === 0,
    named("PMDC_ENCRYPTION_KEY").join(" ") || "Configured",
    { warn: !production && pmdcUsesLegacyCnicKey(env) }
  );
  add("lookup", "Duplicate-check (HMAC) key", named("CNIC_LOOKUP_HMAC_KEY").length === 0, named("CNIC_LOOKUP_HMAC_KEY").join(" ") || "Configured");
  if (resendErrors.length) add("resend", "Resend configuration", false, resendErrors.join(" "));

  const ready = checks.every((c) => c.status === "ok" || (c.status === "warning" && c.id === "reply_to"));
  // Everything except the (deliberately postponed) email settings is fine.
  const onlyEmailPending = !ready && checks.every((c) => c.status === "ok" || c.status === "pending" || (c.status === "warning" && c.id === "reply_to"));
  const pendingSettings = pending
    ? EMAIL_SETTINGS.filter((n) => {
        if (n === "EMAIL_MODE") return true;
        if (n === "EMAIL_FROM") return !env.emailFrom;
        if (n === "EMAIL_REPLY_TO") return !env.emailReplyTo;
        if (n === "ADMIN_NOTIFICATION_EMAIL") return !recipients.length;
        return !env.resendApiKey;
      })
    : [];
  return { ready, production, email_setup: emailSetup, email_pending: pending, only_email_pending: onlyEmailPending, pending_settings: pendingSettings, checks };
}

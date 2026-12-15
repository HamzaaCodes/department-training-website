/**
 * Mailer selection by EMAIL_MODE. Fails closed.
 *
 *   EMAIL_MODE=resend  → real delivery through Resend (production).
 *   EMAIL_MODE=mock    → emails are written to a local folder (default
 *                        .mail-outbox/) for inspection. No network code exists
 *                        in this path, and the Resend client is never created.
 *   unset / invalid    → "disabled": every send is refused. Emails are marked
 *                        failed and stay in the outbox until the mode is fixed.
 *
 * Every mailer has the same interface: { mode, send(message) → { id } }.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createResendMailer } from "./email.mjs";
import { senderAddress } from "./env.mjs";
import { resendConfigErrors } from "./readiness.mjs";

export class EmailConfigError extends Error {}

/** Throws if the email configuration is unsafe for this deployment context. */
export function assertEmailConfig(env) {
  if (env.emailMode === "mock" && env.deployContext === "production") {
    throw new EmailConfigError("EMAIL_MODE=mock is not allowed in the production deploy context. Set EMAIL_MODE=resend.");
  }
  if (env.emailMode === "resend") {
    // e.g. the placeholder sender registrations@your-verified-domain.example
    const errors = resendConfigErrors(env);
    if (errors.length) throw new EmailConfigError(`EMAIL_MODE=resend is not configured: ${errors.join(" ")}`);
  }
}

// Folders that end up in (or feed) deployed artefacts. The mock outbox must
// never be inside them.
const FORBIDDEN_DIRS = ["dist", "public", "src", "netlify", "server", "supabase", ".netlify"];

/** Resolve and validate the mock outbox folder (relative to the project root). */
export function resolveMockDir(env, cwd = process.cwd()) {
  const dir = path.resolve(cwd, env.emailMockDir || ".mail-outbox");
  const rel = path.relative(cwd, dir);
  const first = rel.split(/[\\/]/)[0];
  if (FORBIDDEN_DIRS.includes(first) || rel === "") {
    throw new EmailConfigError(`EMAIL_MOCK_DIR must not be the project root or inside ${FORBIDDEN_DIRS.join(", ")}`);
  }
  return dir;
}

// Defence in depth: even though templates never contain CNIC numbers or
// secrets, captured files are scrubbed before being written to disk.
const CNIC_LIKE = /\b\d{5}-?\d{7}-?\d\b/g;

export function redactForCapture(text, env) {
  let out = String(text ?? "").replace(CNIC_LIKE, "[REDACTED-ID]");
  for (const secret of [env.resendApiKey, env.supabaseServiceRoleKey, env._cnicKey, env._cnicKeyPrevious, env._pmdcKey, env._pmdcKeyPrevious, env._hmacKey]) {
    if (secret && secret.length >= 8) out = out.split(secret).join("[REDACTED-SECRET]");
  }
  return out;
}

/** Local capture mailer. Contains no network code. */
export function createMockMailer(env, { cwd = process.cwd(), log } = {}) {
  const dir = resolveMockDir(env, cwd);
  return {
    mode: "mock",
    dir,
    async send({ to, subject, html, text, idempotencyKey, meta = {} }) {
      const id = `mock_${randomUUID()}`;
      const createdAt = new Date().toISOString();
      const stamp = createdAt.replace(/[:.]/g, "-");
      const base = path.join(dir, `${stamp}_${id}`);
      const record = {
        id,
        mode: "mock",
        delivered: false,
        note: "Captured locally by EMAIL_MODE=mock. This email was NOT sent.",
        created_at: createdAt,
        from: senderAddress(env) || "(EMAIL_FROM not set)",
        to: Array.isArray(to) ? to : [to],
        subject: redactForCapture(subject, env),
        email_type: meta.email_type || null,
        email_log_id: meta.email_log_id || null,
        idempotency_key: idempotencyKey || null,
        text: redactForCapture(text, env),
      };
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(`${base}.json`, JSON.stringify(record, null, 2), { mode: 0o600 });
      await writeFile(`${base}.txt`, `To: ${record.to.join(", ")}\nSubject: ${record.subject}\n\n${record.text}\n`, { mode: 0o600 });
      await writeFile(`${base}.html`, redactForCapture(html, env), { mode: 0o600 });
      // Never log addresses or content.
      log?.info?.("Email captured (mock mode, not sent)", { email_log_id: record.email_log_id, email_type: record.email_type, mock_id: id });
      return { id };
    },
  };
}

/** Refuses every send. Used when EMAIL_MODE is unset or invalid. */
export function createDisabledMailer(env) {
  const shown = env.emailModeRaw ? `"${String(env.emailModeRaw).slice(0, 20)}"` : "not set";
  return {
    mode: "disabled",
    async send() {
      if (!env.emailModeRaw) throw new Error("Email setup pending: email delivery is not configured yet. Nothing was sent; send it from this registration once email is set up.");
      throw new Error(`Email delivery is disabled: EMAIL_MODE is ${shown} (expected "resend" or "mock"). Nothing was sent.`);
    },
  };
}

/** Pick the mailer for the configured mode. */
export function createMailer(env, { fetchImpl, cwd, log } = {}) {
  assertEmailConfig(env);
  if (env.emailMode === "mock") return createMockMailer(env, { cwd, log });
  if (env.emailMode === "resend") return { mode: "resend", ...createResendMailer(env, fetchImpl) };
  return createDisabledMailer(env);
}

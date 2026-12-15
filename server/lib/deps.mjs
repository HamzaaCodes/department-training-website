/**
 * Production dependencies for the Netlify Functions:
 *   db.rpc      → Supabase (service role, server only)
 *   auth        → Supabase Auth token verification
 *   mailer      → chosen by EMAIL_MODE (resend | mock | disabled), see mailer.mjs
 * Tests inject their own implementations instead.
 */
import { createClient } from "@supabase/supabase-js";
import { readEnv } from "./env.mjs";
import { createMailer } from "./mailer.mjs";
import { productionConfigErrors } from "./readiness.mjs";

let cached;

const log = {
  // Structured, minimal logs. Callers must never pass personal data or secrets.
  info: (msg, meta) => console.log(JSON.stringify({ level: "info", msg, ...meta })),
  warn: (msg, meta) => console.warn(JSON.stringify({ level: "warn", msg, ...meta })),
  error: (msg, meta) => console.error(JSON.stringify({ level: "error", msg, ...meta })),
};

/**
 * Validate server configuration. Throws (→ 503 "not configured") when unsafe:
 * missing Supabase settings, or EMAIL_MODE=mock in the production context.
 */
export function validateServerConfig(env) {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
    throw new Error("Supabase is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)");
  }
  if (env.deployContext === "production") {
    const errors = productionConfigErrors(env);
    if (errors.length) throw new Error(`Production configuration error: ${errors.join(" ")}`);
  }
  // Builds the mailer once to validate EMAIL_MODE / EMAIL_MOCK_DIR.
  return createMailer(env, { log });
}

export function productionDeps() {
  if (cached) return cached;
  const env = readEnv();
  const mailer = validateServerConfig(env);
  if (mailer.mode === "disabled") {
    log.warn("EMAIL_MODE is not set to resend or mock: emails will NOT be sent", { email_mode: "disabled" });
  } else if (mailer.mode === "mock") {
    log.warn("EMAIL_MODE=mock: emails are captured locally and NOT sent", { email_mode: "mock" });
  }
  const supabase = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  cached = {
    env,
    log,
    now: () => new Date(),
    db: {
      rpc: (name, args) => supabase.rpc(name, args),
    },
    auth: {
      async getUser(token) {
        const { data, error } = await supabase.auth.getUser(token);
        if (error || !data?.user) return null;
        return { id: data.user.id, email: data.user.email };
      },
    },
    mailer,
  };
  return cached;
}

/** Wrap a handler for Netlify's (Request, Context) signature. */
export function netlifyHandler(handler) {
  return async (req, context) => {
    let deps;
    try {
      deps = productionDeps();
    } catch (err) {
      log.error("Configuration error", { message: err.message });
      return new Response(JSON.stringify({ ok: false, error: { code: "NOT_CONFIGURED", message: "The registration service is not configured yet." } }), {
        status: 503,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    return handler(req, deps, context);
  };
}

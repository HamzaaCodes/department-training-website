/**
 * Test dependencies for the scheduled jobs: real SQL (PGlite) + fake mailer.
 */
import { randomBytes } from "node:crypto";
import { createTestDb, pgRpcAdapter } from "./db.mjs";
import { readEnv } from "../../server/lib/env.mjs";

export function testEnv(overrides = {}) {
  return readEnv({
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-test-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-test-key",
    RESEND_API_KEY: "re_test",
    EMAIL_FROM: "registrations@example.org",
    ADMIN_NOTIFICATION_EMAIL: "principal.nmc@nmu.edu.pk",
    CNIC_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    PMDC_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    CNIC_LOOKUP_HMAC_KEY: randomBytes(32).toString("base64"),
    APP_BASE_URL: "https://wetlab.example.org",
    ...overrides,
  });
}

export function fakeMailer() {
  const mailer = {
    sent: [],
    attempts: 0,
    failNext: 0,
    failAll: false,
    async send(message) {
      mailer.attempts += 1;
      if (mailer.failAll || mailer.failNext > 0) {
        if (mailer.failNext > 0) mailer.failNext -= 1;
        throw new Error("Resend error 503: service unavailable");
      }
      const id = `msg_${mailer.sent.length + 1}`;
      mailer.sent.push({ ...message, id });
      return { id };
    },
  };
  return mailer;
}

export async function createTestContext() {
  const pg = await createTestDb();
  const tokens = new Map();
  const mailer = fakeMailer();
  const logs = [];
  const deps = {
    env: testEnv(),
    db: pgRpcAdapter(pg),
    mailer,
    now: () => new Date(),
    log: {
      info: (msg, meta) => logs.push({ level: "info", msg, meta }),
      warn: (msg, meta) => logs.push({ level: "warn", msg, meta }),
      error: (msg, meta) => logs.push({ level: "error", msg, meta }),
    },
  };

  return { pg, deps, mailer, logs };
}

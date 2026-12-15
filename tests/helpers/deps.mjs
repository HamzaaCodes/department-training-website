/**
 * Test dependencies: real SQL (PGlite) + fake Supabase Auth + fake mailer.
 */
import { randomBytes } from "node:crypto";
import { createTestDb, pgRpcAdapter, createAdmin } from "./db.mjs";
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
    auth: {
      async getUser(token) {
        return tokens.get(token) || null;
      },
    },
    mailer,
    now: () => new Date(),
    log: {
      info: (msg, meta) => logs.push({ level: "info", msg, meta }),
      warn: (msg, meta) => logs.push({ level: "warn", msg, meta }),
      error: (msg, meta) => logs.push({ level: "error", msg, meta }),
    },
  };

  async function login(opts = {}) {
    const { authUserId, adminId } = await createAdmin(pg, opts);
    const token = `token-${randomBytes(16).toString("hex")}`;
    tokens.set(token, { id: authUserId, email: opts.email || "admin@example.org" });
    return { token, adminId, authUserId };
  }

  /** A signed-in Supabase user who is NOT an administrator. */
  async function loginNonAdmin() {
    const user = await pg.query("insert into auth.users (email) values ('someone@example.org') returning id");
    const token = `token-${randomBytes(16).toString("hex")}`;
    tokens.set(token, { id: user.rows[0].id, email: "someone@example.org" });
    return { token };
  }

  return { pg, deps, mailer, logs, login, loginNonAdmin };
}

let ipCounter = 0;
/** Fresh client IP per call unless given, so rate limits don't interfere. */
export function ctx(ip) {
  ipCounter += 1;
  return { ip: ip || `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}` };
}

export function jsonRequest(url, method, body, token) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request(`https://wetlab.example.org${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function getRequest(url, token) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request(`https://wetlab.example.org${url}`, { method: "GET", headers });
}

let seq = 0;
/** A valid public registration payload with unique identity values. */
export function validRegistration(workshopId, overrides = {}) {
  seq += 1;
  const n = String(seq).padStart(7, "0");
  return {
    full_name: "Ayesha Khan",
    father_name: "Imran Khan",
    id_document_type: "CNIC",
    cnic: `36302-${n}-1`,
    designation: "RESIDENT",
    training_year: "Year 2",
    institution: "Nishtar Hospital, Multan",
    pmdc_number: `${10000 + seq}-P`,
    mobile_number: "0300 1234567",
    email: `participant${seq}@example.org`,
    workshop_id: workshopId,
    phaco_experience: "OBSERVED",
    cases_performed: "N/A",
    learning_expectations: "Improve my suturing technique.",
    declaration_accepted: true,
    ...overrides,
  };
}

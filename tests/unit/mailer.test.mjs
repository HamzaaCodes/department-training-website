/**
 * EMAIL_MODE selection, fail-closed behaviour, production guard, mock capture
 * and redaction. No test here may reach the network.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readEnv, parseEmailMode } from "../../server/lib/env.mjs";
import { createMailer, assertEmailConfig, resolveMockDir, redactForCapture, EmailConfigError } from "../../server/lib/mailer.mjs";
import { validateServerConfig } from "../../server/lib/deps.mjs";

const REAL_LOOKING_KEY = "re_LiveLookingKey_1234567890abcdef";
let cwd;
let fetchSpy;

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "owl-mailer-"));
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("NETWORK CALL ATTEMPTED");
  });
});
afterEach(() => {
  fetchSpy.mockRestore();
  rmSync(cwd, { recursive: true, force: true });
});

const env = (o = {}) =>
  readEnv({ RESEND_API_KEY: REAL_LOOKING_KEY, EMAIL_FROM: "registrations@example.org", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc-key-123456789", ...o });

// A complete, valid production configuration (synthetic values).
const PROD_OK = {
  CONTEXT: "production",
  SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  APP_BASE_URL: "https://wetlab.example-hospital.pk",
  ADMIN_NOTIFICATION_EMAIL: "wetlab-office@nishtar-example.pk",
  EMAIL_MODE: "resend",
  EMAIL_FROM: "registrations@mail.nishtar-example.pk",
  CNIC_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  PMDC_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
  CNIC_LOOKUP_HMAC_KEY: Buffer.alloc(32, 2).toString("base64"),
};

const message = { to: ["synthetic.participant@example.org"], subject: "Test subject", html: "<p>Hello</p>", text: "Hello", idempotencyKey: "k1", meta: { email_type: "ACKNOWLEDGEMENT", email_log_id: "e1" } };

describe("EMAIL_MODE parsing (fail closed)", () => {
  it("accepts only resend and mock", () => {
    expect(parseEmailMode("resend")).toBe("resend");
    expect(parseEmailMode(" MOCK ")).toBe("mock");
    for (const bad of [undefined, "", "smtp", "production", "true", "mock;resend", "resend "]) {
      expect(parseEmailMode(bad), String(bad)).toBe(bad === "resend " ? "resend" : "disabled");
    }
  });

  it("unset or invalid EMAIL_MODE never sends and never touches the network", async () => {
    for (const mode of [undefined, "", "smtp", "Resnd"]) {
      const mailer = createMailer(env({ EMAIL_MODE: mode }), { cwd });
      expect(mailer.mode).toBe("disabled");
      await expect(mailer.send(message)).rejects.toThrow(mode ? /Email delivery is disabled/ : /Email setup pending/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readdirSync(cwd)).toEqual([]); // nothing captured either
  });
});

describe("production guard", () => {
  it("refuses EMAIL_MODE=mock in the Netlify production context", () => {
    expect(() => assertEmailConfig(env({ EMAIL_MODE: "mock", CONTEXT: "production" }))).toThrow(EmailConfigError);
    expect(() => createMailer(env({ EMAIL_MODE: "mock", CONTEXT: "production" }), { cwd })).toThrow(/not allowed in the production/);
    expect(() => validateServerConfig(env({ ...PROD_OK, EMAIL_MODE: "mock" }))).toThrow(/not allowed in the production/);
  });

  it("allows mock in dev / previews and resend in production", () => {
    expect(createMailer(env({ EMAIL_MODE: "mock", CONTEXT: "dev" }), { cwd }).mode).toBe("mock");
    expect(createMailer(env({ EMAIL_MODE: "mock", CONTEXT: "deploy-preview" }), { cwd }).mode).toBe("mock");
    expect(createMailer(env({ EMAIL_MODE: "resend", CONTEXT: "production" }), { cwd }).mode).toBe("resend");
  });
});

describe("mock mailer", () => {
  it("captures to .mail-outbox and makes NO network request, even with a real-looking Resend key", async () => {
    const mailer = createMailer(env({ EMAIL_MODE: "mock" }), { cwd });
    const res = await mailer.send(message);
    expect(res.id).toMatch(/^mock_[0-9a-f-]{36}$/);
    expect(fetchSpy).not.toHaveBeenCalled();
    const files = readdirSync(path.join(cwd, ".mail-outbox"));
    expect(files.filter((f) => f.endsWith(".json"))).toHaveLength(1);
    expect(files.filter((f) => f.endsWith(".html"))).toHaveLength(1);
    expect(files.filter((f) => f.endsWith(".txt"))).toHaveLength(1);
    const json = JSON.parse(readFileSync(path.join(cwd, ".mail-outbox", files.find((f) => f.endsWith(".json"))), "utf8"));
    expect(json).toMatchObject({ mode: "mock", delivered: false, to: ["synthetic.participant@example.org"], email_type: "ACKNOWLEDGEMENT" });
    expect(JSON.stringify(json)).not.toContain(REAL_LOOKING_KEY);
  });

  it("does not construct a Resend client in mock mode", async () => {
    const fetchImpl = vi.fn();
    const mailer = createMailer(env({ EMAIL_MODE: "mock" }), { cwd, fetchImpl });
    await mailer.send(message);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("redacts CNIC-like numbers and secrets from captured files", async () => {
    const e = env({ EMAIL_MODE: "mock", CNIC_ENCRYPTION_KEY: "c2VjcmV0LWVuY3J5cHRpb24ta2V5LXZhbHVlLTEyMzQ=" });
    const mailer = createMailer(e, { cwd });
    await mailer.send({ ...message, text: `CNIC 35202-1234567-1 / 3520212345671 key ${REAL_LOOKING_KEY} ${e._cnicKey}`, html: `<p>35202-1234567-1</p>` });
    const dir = path.join(cwd, ".mail-outbox");
    const all = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "utf8")).join("\n");
    expect(all).not.toMatch(/35202-?1234567-?1/);
    expect(all).not.toContain(REAL_LOOKING_KEY);
    expect(all).not.toContain(e._cnicKey);
    expect(all).toContain("[REDACTED-ID]");
    expect(redactForCapture("ok 12345", e)).toBe("ok 12345");
  });

  it("refuses an outbox folder inside deployable or source folders", () => {
    for (const bad of ["dist/mail", "public/mail", "src/x", "netlify/x", "server/x", ".", "supabase/x"]) {
      expect(() => resolveMockDir(env({ EMAIL_MOCK_DIR: bad }), cwd), bad).toThrow(EmailConfigError);
    }
    expect(resolveMockDir(env({ EMAIL_MOCK_DIR: ".mail-outbox" }), cwd)).toBe(path.join(cwd, ".mail-outbox"));
  });
});

describe("resend mode (production compatibility)", () => {
  it("still calls the Resend API with auth, idempotency key and sender name", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "re_msg_1" }), { status: 200 });
    };
    const mailer = createMailer(env({ EMAIL_MODE: "resend" }), { cwd, fetchImpl });
    const res = await mailer.send(message);
    expect(res.id).toBe("re_msg_1");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].init.headers.Authorization).toBe(`Bearer ${REAL_LOOKING_KEY}`);
    expect(calls[0].init.headers["Idempotency-Key"]).toBe("k1");
    const body = JSON.parse(calls[0].init.body);
    expect(body).toEqual({ from: "Ophthalmic Wet Lab Registration Team <registrations@example.org>", to: ["synthetic.participant@example.org"], subject: "Test subject", html: "<p>Hello</p>", text: "Hello" });
    expect(body).not.toHaveProperty("meta"); // local labels are never sent to Resend
    expect(readdirSync(cwd)).toEqual([]); // nothing captured locally
  });
});

describe("create-admin invitation guard", () => {
  const run = (envOverrides, args) =>
    spawnSync(process.execPath, ["scripts/create-admin.mjs", "--email", "synthetic.admin@example.org", "--name", "Synthetic Admin", ...args], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "x", ...envOverrides },
      encoding: "utf8",
      timeout: 20000,
    });

  it("refuses --invite in mock mode (and when EMAIL_MODE is unset) before any network call", () => {
    for (const mode of ["mock", undefined]) {
      const r = run(mode ? { EMAIL_MODE: mode } : {}, ["--invite"]);
      expect(r.status, `EMAIL_MODE=${mode}`).toBe(2);
      expect(r.stderr).toMatch(/Refusing --invite/);
    }
  });

  it("allows --invite past the guard only with EMAIL_MODE=resend or --allow-auth-email", () => {
    // Port 9 is closed, so getting past the guard shows up as a connection failure (exit 1), not exit 2.
    expect(run({ EMAIL_MODE: "resend" }, ["--invite"]).status).toBe(1);
    expect(run({ EMAIL_MODE: "mock" }, ["--invite", "--allow-auth-email"]).status).toBe(1);
  });
});

describe("production configuration guards", () => {
  it("accepts a complete production configuration", () => {
    expect(validateServerConfig(env(PROD_OK)).mode).toBe("resend");
  });

  it.each([
    [{ APP_BASE_URL: "http://localhost:8888" }, /APP_BASE_URL/],
    [{ APP_BASE_URL: "" }, /APP_BASE_URL/],
    [{ SUPABASE_URL: "https://ubnhadwbohevigjwnuse.supabase.co" }, /TESTING project/],
    [{ ADMIN_NOTIFICATION_EMAIL: "synthetic.admin@example.org" }, /ADMIN_NOTIFICATION_EMAIL/],
    [{ CNIC_ENCRYPTION_KEY: "" }, /CNIC_ENCRYPTION_KEY/],
    [{ CNIC_LOOKUP_HMAC_KEY: "short" }, /CNIC_LOOKUP_HMAC_KEY/],
    [{ PMDC_ENCRYPTION_KEY: "" }, /PMDC_ENCRYPTION_KEY/],
    [{ PMDC_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64") }, /must be different/],
    [{ EMAIL_FROM: "registrations@your-verified-domain.example" }, /EMAIL_FROM/],
    [{ RESEND_API_KEY: "re_replace_with_api_key" }, /RESEND_API_KEY/],
  ])("refuses production with %j", (override, msg) => {
    expect(() => validateServerConfig(env({ ...PROD_OK, ...override }))).toThrow(msg);
  });

  it("the same localhost/testing values are fine outside production (local development)", () => {
    expect(() => validateServerConfig(env({ EMAIL_MODE: "mock", APP_BASE_URL: "http://localhost:8888", SUPABASE_URL: "https://ubnhadwbohevigjwnuse.supabase.co", ADMIN_NOTIFICATION_EMAIL: "synthetic.admin@example.org" }))).not.toThrow();
  });

  it("resend mode refuses the placeholder sender in ANY context", () => {
    expect(() => createMailer(env({ EMAIL_MODE: "resend", EMAIL_FROM: "registrations@your-verified-domain.example" }), { cwd })).toThrow(/EMAIL_FROM/);
  });
});

describe("system status report (admin Settings)", () => {
  it("is ready for a complete production configuration and never contains secrets", async () => {
    const { readinessReport } = await import("../../server/lib/readiness.mjs");
    const e = env({ ...PROD_OK, EMAIL_REPLY_TO: "wetlab-office@nishtar-example.pk" });
    const report = readinessReport(e, "resend");
    expect(report.ready).toBe(true);
    const raw = JSON.stringify(report);
    for (const secret of [REAL_LOOKING_KEY, PROD_OK.CNIC_ENCRYPTION_KEY, PROD_OK.CNIC_LOOKUP_HMAC_KEY, "svc-key-123456789"]) expect(raw).not.toContain(secret);
  });

  it("flags mock mode, the testing database, localhost links and test recipients", async () => {
    const { readinessReport } = await import("../../server/lib/readiness.mjs");
    const report = readinessReport(env({ EMAIL_MODE: "mock", CONTEXT: "dev", APP_BASE_URL: "http://localhost:8888", SUPABASE_URL: "https://ubnhadwbohevigjwnuse.supabase.co", ADMIN_NOTIFICATION_EMAIL: "synthetic.admin@example.org" }), "mock");
    expect(report.ready).toBe(false);
    const by = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(by.database.detail).toMatch(/Testing project/);
    expect(by.email_mode.detail).toMatch(/Mock/);
    expect(by.app_url.status).not.toBe("ok");
    expect(by.notifications.status).not.toBe("ok");
  });
});

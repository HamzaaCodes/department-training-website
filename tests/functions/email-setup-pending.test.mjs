/**
 * Production with the email settings deliberately left unset (EMAIL_MODE,
 * EMAIL_FROM, EMAIL_REPLY_TO, ADMIN_NOTIFICATION_EMAIL, RESEND_API_KEY):
 * the system must keep working, send nothing (no network), keep every email
 * as "not sent" with a clear reason, and report "email setup pending".
 * All participant data is synthetic.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createTestContext, ctx, jsonRequest, getRequest, validRegistration } from "../helpers/deps.mjs";
import { workshopBySlug } from "../helpers/db.mjs";
import { readEnv } from "../../server/lib/env.mjs";
import { createMailer } from "../../server/lib/mailer.mjs";
import { validateServerConfig } from "../../server/lib/deps.mjs";
import { readinessReport, emailSetupState, EMAIL_SETTINGS } from "../../server/lib/readiness.mjs";
import * as pub from "../../server/handlers/public.mjs";
import * as admin from "../../server/handlers/admin.mjs";

// Production configuration exactly as currently deployed: everything but email.
const PROD_NO_EMAIL = {
  CONTEXT: "production",
  SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
  SUPABASE_ANON_KEY: "anon-test",
  APP_BASE_URL: "https://wetlab.example-hospital.pk",
  CNIC_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  PMDC_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
  CNIC_LOOKUP_HMAC_KEY: Buffer.alloc(32, 2).toString("base64"),
};

let t, token, fetchSpy, squint;
beforeAll(async () => {
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    throw new Error(`network call attempted: ${url}`);
  });
  t = await createTestContext();
  t.deps.env = readEnv(PROD_NO_EMAIL);
  t.deps.mailer = validateServerConfig(t.deps.env); // the real production start-up path
  ({ token } = await t.login());
  squint = await workshopBySlug(t.pg, "squint-station");
});
afterAll(() => fetchSpy.mockRestore());

const call = async (handler, req) => {
  const res = await handler(req, t.deps, ctx());
  return { status: res.status, body: await res.json() };
};

describe("production with email setup pending", () => {
  it("starts (no 503) with a fail-closed mailer", () => {
    expect(t.deps.mailer.mode).toBe("disabled");
    expect(emailSetupState(t.deps.env, "disabled")).toBe("pending");
  });

  it("accepts a registration, says so honestly, and sends nothing", async () => {
    const body = validRegistration(squint.id, { email: "synthetic.pending@example.org" });
    const res = await call(pub.submitRegistration, jsonRequest("/api/submit-registration", "POST", body));
    expect(res.status).toBe(201);
    expect(res.body).toEqual(pub.submissionAccepted(t.deps));
    expect(res.body.email_notifications).toBe(false);
    const logs = (await t.pg.query("select email_type, delivery_status, error_message from email_logs")).rows;
    // No admin recipients configured → no admin alert at all; the acknowledgement is kept, not sent.
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ email_type: "ACKNOWLEDGEMENT", delivery_status: "failed" });
    expect(logs[0].error_message).toMatch(/^Email setup pending/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("approval still works; the confirmation is kept as a draft and sending it is refused safely", async () => {
    const id = (await t.pg.query("select id from registrations where email = 'synthetic.pending@example.org'")).rows[0].id;
    const ap = await call(admin.adminApproveRegistration, jsonRequest("/api/admin-approve-registration", "POST", { id }, token));
    expect(ap.status).toBe(200);
    expect(ap.body.registration_number).toMatch(/^[A-Z]+-\d{4}-\d{5}$/);
    const send = await call(admin.adminSendEmail, jsonRequest("/api/admin-send-email", "POST", { action: "send", email_log_id: ap.body.email_log_id }, token));
    const row = (await t.pg.query("select delivery_status, error_message from email_logs where id = $1", [ap.body.email_log_id])).rows[0];
    expect(row.delivery_status).toBe("failed");
    expect(row.error_message).toMatch(/^Email setup pending/);
    expect(send.status).toBeLessThan(500);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("System status reports 'email setup pending' and lists exactly the postponed settings", async () => {
    const res = await call(admin.adminSettings, getRequest("/api/admin-settings", token));
    const s = res.body.system_status;
    expect(s.ready).toBe(false);
    expect(s.email_pending).toBe(true);
    expect(s.only_email_pending).toBe(true);
    expect(s.pending_settings).toEqual(EMAIL_SETTINGS);
    expect(s.checks.find((c) => c.id === "email_mode")).toMatchObject({ status: "pending" });
    expect(s.checks.filter((c) => c.status === "error")).toEqual([]);
    expect(JSON.stringify(s)).not.toMatch(/service-role-test|anon-test/);
  });

  it("admin banner and login know email is pending; password reset by email is not offered", async () => {
    const me = await call(admin.adminMe, getRequest("/api/admin-me", token));
    expect(me.body).toMatchObject({ email_mode: "disabled", email_setup: "pending" });
    const cfg = await call(pub.getAdminConfig, getRequest("/api/admin-config"));
    expect(cfg.body).toMatchObject({ passwordResetEnabled: false, passwordResetUnavailableReason: "email_pending" });
  });

  it("a half-configured email setup is NOT silently accepted (start-up refuses it)", () => {
    expect(() => validateServerConfig(readEnv({ ...PROD_NO_EMAIL, EMAIL_MODE: "resend" }))).toThrow(/RESEND_API_KEY|EMAIL_FROM/);
  });

  it("an unrecognised EMAIL_MODE is reported as invalid, not as pending", () => {
    const env = readEnv({ ...PROD_NO_EMAIL, EMAIL_MODE: "smtp" });
    const r = readinessReport(env, createMailer(env).mode, {});
    expect(r.email_setup).toBe("invalid");
    expect(r.email_pending).toBe(false);
    expect(r.checks.find((c) => c.id === "email_mode").status).toBe("error");
  });

  it("local mock mode is unaffected", () => {
    const env = readEnv({ EMAIL_MODE: "mock", EMAIL_MOCK_DIR: ".mail-outbox-test-unused" });
    expect(createMailer(env).mode).toBe("mock");
    expect(readinessReport(env, "mock", {}).email_setup).toBe("mock");
  });
});

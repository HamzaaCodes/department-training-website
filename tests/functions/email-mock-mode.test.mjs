/**
 * Every email workflow executed with EMAIL_MODE=mock through the real
 * handlers + real SQL, proving that:
 *   • no network request is ever made (global fetch is a tripwire),
 *   • workflows behave exactly as in production (rows end up "sent"),
 *   • captured files contain no CNIC / PMDC numbers or secrets.
 * Also: disabled mode (unset EMAIL_MODE) and resend-mode compatibility.
 * All participant data is synthetic.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { createTestContext, ctx, jsonRequest, getRequest, validRegistration, testEnv } from "../helpers/deps.mjs";
import { workshopBySlug } from "../helpers/db.mjs";
import { createMailer } from "../../server/lib/mailer.mjs";
import * as pub from "../../server/handlers/public.mjs";
import * as admin from "../../server/handlers/admin.mjs";
import { processEmailQueue } from "../../server/handlers/scheduled.mjs";

const RESEND_KEY = `re_${randomBytes(18).toString("hex")}`; // real-looking, must never be used
let t, outboxCwd, fetchSpy, token, squint, suturing;
const participants = [];

async function submit(body) {
  participants.push(body);
  const res = await pub.submitRegistration(jsonRequest("/api/submit-registration", "POST", body), t.deps, ctx());
  return res.status;
}
async function call(handler, req) {
  const res = await handler(req, t.deps, ctx());
  return { status: res.status, body: await res.json() };
}
const regId = async (email) => (await t.pg.query("select id from registrations where email = $1", [email])).rows[0].id;
const post = (fn, url, body) => call(fn, jsonRequest(url, "POST", body, token));
const sendDraft = (emailLogId, extra = {}) => post(admin.adminSendEmail, "/api/admin-send-email", { action: "send", email_log_id: emailLogId, ...extra });
const capturedFiles = () => {
  const dir = path.join(outboxCwd, ".mail-outbox");
  try {
    return readdirSync(dir).map((f) => ({ name: f, content: readFileSync(path.join(dir, f), "utf8") }));
  } catch {
    return [];
  }
};
const capturedJson = () => capturedFiles().filter((f) => f.name.endsWith(".json")).map((f) => JSON.parse(f.content));

beforeAll(async () => {
  t = await createTestContext();
  outboxCwd = mkdtempSync(path.join(tmpdir(), "owl-outbox-"));
  t.deps.env = testEnv({ EMAIL_MODE: "mock", RESEND_API_KEY: RESEND_KEY, CONTEXT: "dev" });
  t.deps.mailer = createMailer(t.deps.env, { cwd: outboxCwd });
  // Tripwire: ANY network request fails the test.
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    throw new Error(`Network request attempted in mock mode: ${url}`);
  });
  ({ token } = await t.login({ email: "synthetic.admin@example.org", name: "Synthetic Admin" }));
  squint = await workshopBySlug(t.pg, "squint-station");
  suturing = await workshopBySlug(t.pg, "suturing-on-silicon-pads");
});

afterAll(() => {
  fetchSpy.mockRestore();
  rmSync(outboxCwd, { recursive: true, force: true });
});

describe("EMAIL_MODE=mock: complete workflows without any delivery", () => {
  it("reports mock mode to the admin dashboard and hides password reset", async () => {
    const me = await call(admin.adminMe, getRequest("/api/admin-me", token));
    expect(me.body.email_mode).toBe("mock");
    const cfg = await call(pub.getAdminConfig, getRequest("/api/admin-config"));
    expect(cfg.body.passwordResetEnabled).toBe(false);
  });

  it("registration: acknowledgement + admin notification are captured, not sent", async () => {
    expect(await submit(validRegistration(squint.id, { email: "synthetic.one@example.org", full_name: "Synthetic One" }))).toBe(201);
    const id = await regId("synthetic.one@example.org");
    const logs = await t.pg.query("select email_type, delivery_status, provider_message_id from email_logs where registration_id = $1 order by email_type", [id]);
    expect(logs.rows.map((r) => [r.email_type, r.delivery_status])).toEqual([["ACKNOWLEDGEMENT", "sent"], ["ADMIN_NOTIFICATION", "sent"]]);
    for (const r of logs.rows) expect(r.provider_message_id).toMatch(/^mock_/);
    const types = capturedJson().map((m) => m.email_type).sort();
    expect(types).toEqual(["ACKNOWLEDGEMENT", "ADMIN_NOTIFICATION"]);
    expect(capturedJson().find((m) => m.email_type === "ADMIN_NOTIFICATION").to).toEqual(["principal.nmc@nmu.edu.pk"]);
  });

  it("duplicate notice is captured", async () => {
    const original = participants[0];
    expect(await submit({ ...validRegistration(squint.id), cnic: original.cnic, email: "synthetic.probe@example.org" })).toBe(201);
    expect(capturedJson().some((m) => m.email_type === "DUPLICATE_NOTICE" && m.to[0] === "synthetic.one@example.org")).toBe(true);
  });

  it("approval → edited confirmation email is captured", async () => {
    const id = await regId("synthetic.one@example.org");
    const ap = await post(admin.adminApproveRegistration, "/api/admin-approve-registration", { id });
    expect(ap.status).toBe(200);
    const sent = await sendDraft(ap.body.email_log_id, { additional_instructions: "Report to Ward 15 at 8:30 AM." });
    expect(sent.body.delivered).toBe(true);
    expect(sent.body.email.provider_message_id).toMatch(/^mock_/);
    const conf = capturedJson().find((m) => m.email_type === "CONFIRMATION");
    expect(conf.text).toContain(`Registration Number: ${ap.body.registration_number}`);
    expect(conf.text).toContain("Additional instructions:\nReport to Ward 15 at 8:30 AM.");
    // Idempotency still enforced in mock mode.
    expect((await sendDraft(ap.body.email_log_id)).status).toBe(409);
  });

  it("rejection, waitlist, cancellation, waitlist promotion and custom emails are captured", async () => {
    for (const n of ["two", "three", "four"]) {
      expect(await submit(validRegistration(suturing.id, { email: `synthetic.${n}@example.org`, full_name: `Synthetic ${n[0].toUpperCase()}${n.slice(1)}` }))).toBe(201);
    }
    const two = await regId("synthetic.two@example.org");
    const three = await regId("synthetic.three@example.org");
    const four = await regId("synthetic.four@example.org");

    const rej = await post(admin.adminRejectRegistration, "/api/admin-reject-registration", { id: two });
    expect((await sendDraft(rej.body.email_log_id)).body.delivered).toBe(true);

    const wl = await post(admin.adminWaitlistRegistration, "/api/admin-waitlist-registration", { id: three });
    expect((await sendDraft(wl.body.email_log_id)).body.delivered).toBe(true);

    const ap = await post(admin.adminApproveRegistration, "/api/admin-approve-registration", { id: four });
    await post(admin.adminSendEmail, "/api/admin-send-email", { action: "discard", email_log_id: ap.body.email_log_id });
    const cancel = await post(admin.adminCancelRegistration, "/api/admin-cancel-registration", { id: four });
    expect(cancel.body.seat_released).toBe(true);
    expect((await sendDraft(cancel.body.email_log_id)).body.delivered).toBe(true);

    const promo = await post(admin.adminApproveRegistration, "/api/admin-approve-registration", { id: three });
    expect(promo.body.email_type).toBe("WAITLIST_PROMOTION");
    expect((await sendDraft(promo.body.email_log_id)).body.delivered).toBe(true);

    const custom = await post(admin.adminSendEmail, "/api/admin-send-email", {
      action: "compose", registration_id: two, client_request_id: "8d0f7c1e-2a4b-4c6d-9e8f-0a1b2c3d4e5f",
      email_type: "CUSTOM", subject: "Venue information", body_text: "Dear Synthetic Two,\n\nVenue: Ward 15.\n\nRegards,\n\nTeam",
    });
    expect(custom.body.delivered).toBe(true);

    const types = capturedJson().map((m) => m.email_type);
    for (const type of ["REJECTION", "WAITLIST", "CANCELLATION", "WAITLIST_PROMOTION", "CUSTOM"]) expect(types, type).toContain(type);
  });

  it("scheduled retry job delivers queued system emails through the mock mailer", async () => {
    // Simulate an outage: disabled mailer → emails fail and stay in the outbox.
    const mockMailer = t.deps.mailer;
    t.deps.mailer = createMailer(testEnv({ EMAIL_MODE: "" }), { cwd: outboxCwd });
    expect(await submit(validRegistration(suturing.id, { email: "synthetic.later@example.org", full_name: "Synthetic Later" }))).toBe(201);
    const id = await regId("synthetic.later@example.org");
    const failed = await t.pg.query("select delivery_status, error_message from email_logs where registration_id = $1", [id]);
    expect(failed.rows.every((r) => r.delivery_status === "failed" && /^Email setup pending/.test(r.error_message))).toBe(true);

    t.deps.mailer = mockMailer;
    const summary = await processEmailQueue(t.deps);
    expect(summary.sent).toBeGreaterThanOrEqual(2);
    const after = await t.pg.query("select delivery_status, provider_message_id from email_logs where registration_id = $1", [id]);
    expect(after.rows.every((r) => r.delivery_status === "sent" && r.provider_message_id.startsWith("mock_"))).toBe(true);
  });

  it("made ZERO network requests across all workflows", () => {
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("every sent email row has a matching captured file", async () => {
    const rows = await t.pg.query("select provider_message_id from email_logs where delivery_status = 'sent'");
    const ids = new Set(capturedJson().map((m) => m.id));
    expect(rows.rows.length).toBeGreaterThanOrEqual(12);
    for (const r of rows.rows) expect(ids.has(r.provider_message_id)).toBe(true);
  });

  it("captured files contain no CNIC, PMDC numbers or secrets", () => {
    const all = capturedFiles().map((f) => f.content).join("\n");
    for (const p of participants) {
      expect(all).not.toContain(p.cnic);
      expect(all).not.toContain(p.cnic.replace(/-/g, ""));
      expect(all).not.toContain(p.pmdc_number);
    }
    for (const secret of [RESEND_KEY, t.deps.env._cnicKey, t.deps.env._hmacKey, t.deps.env.supabaseServiceRoleKey]) {
      expect(all).not.toContain(secret);
    }
    expect(all).not.toMatch(/encrypted_|lookup_hash|v1:[A-Za-z0-9_-]{10,}:/);
  });
});

describe("EMAIL_MODE=resend: production behaviour is unchanged", () => {
  it("delivers the same workflow through the Resend API (fake fetch)", async () => {
    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: `re_${calls.length}` }), { status: 200 });
    };
    const ctx2 = await createTestContext();
    ctx2.deps.env = testEnv({ EMAIL_MODE: "resend", RESEND_API_KEY: RESEND_KEY, CONTEXT: "production" });
    ctx2.deps.mailer = createMailer(ctx2.deps.env, { fetchImpl: fakeFetch, cwd: outboxCwd });
    const before = capturedFiles().length;
    const ws = await workshopBySlug(ctx2.pg, "squint-station");
    const res = await pub.submitRegistration(jsonRequest("/api/submit-registration", "POST", validRegistration(ws.id, { email: "synthetic.prod@example.org" })), ctx2.deps, ctx());
    expect(res.status).toBe(201);
    expect(calls).toHaveLength(2); // acknowledgement + admin notification
    for (const c of calls) {
      expect(c.url).toBe("https://api.resend.com/emails");
      expect(c.init.headers.Authorization).toBe(`Bearer ${RESEND_KEY}`);
      expect(c.init.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}-[0-9a-f]{24}$/);
      expect(JSON.parse(c.init.body).from).toBe("Ophthalmic Wet Lab Registration Team <registrations@example.org>");
    }
    const rows = await ctx2.pg.query("select delivery_status, provider_message_id from email_logs order by provider_message_id");
    expect(rows.rows).toEqual([{ delivery_status: "sent", provider_message_id: "re_1" }, { delivery_status: "sent", provider_message_id: "re_2" }]);
    expect(capturedFiles().length).toBe(before); // nothing written locally in resend mode
  });
});

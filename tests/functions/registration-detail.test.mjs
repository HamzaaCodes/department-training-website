/**
 * Registration detail page ↔ /api/get-registration-details, the single secure
 * retrieval path used by the page. Synthetic participant data only.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { createTestContext, ctx, jsonRequest, getRequest, validRegistration } from "../helpers/deps.mjs";
import { workshopBySlug } from "../helpers/db.mjs";
import { registrationDetailPath, registrationIdFromUrl } from "../../server/lib/admin-urls.mjs";
import * as pub from "../../server/handlers/public.mjs";
import * as admin from "../../server/handlers/admin.mjs";

let t, adminToken, squint, reg, input;
const call = async (handler, req) => {
  const res = await handler(req, t.deps, ctx());
  return { status: res.status, body: await res.json() };
};
const details = (id, token, extra = "") => call(admin.getRegistrationDetails, getRequest(`/api/get-registration-details?id=${encodeURIComponent(id)}${extra}`, token));

beforeAll(async () => {
  t = await createTestContext();
  ({ token: adminToken } = await t.login({ email: "detail.admin@example.org", name: "Detail Admin" }));
  squint = await workshopBySlug(t.pg, "squint-station");
  input = validRegistration(squint.id, { email: "synthetic.detail@example.org", full_name: "Synthetic Detail" });
  const res = await pub.submitRegistration(jsonRequest("/api/submit-registration", "POST", input), t.deps, ctx());
  expect(res.status).toBe(201);
  reg = (await t.pg.query("select id, application_reference from registrations where email = $1", [input.email])).rows[0];
});

describe("opening a registration", () => {
  it("an authenticated active admin can open an existing registration", async () => {
    const { status, body } = await details(reg.id, adminToken);
    expect(status).toBe(200);
    expect(body.registration).toMatchObject({ id: reg.id, application_reference: reg.application_reference, full_name: "Synthetic Detail", email: "synthetic.detail@example.org" });
    expect(body.workshop.name).toBe("Squint Station");
    expect(Array.isArray(body.history)).toBe(true);
    expect(Array.isArray(body.emails)).toBe(true);
  });

  it("the Review link opens exactly that registration (link → page id → API)", async () => {
    const { body: list } = await call(admin.adminListRegistrations, getRequest("/api/admin-list-registrations?search=Synthetic%20Detail", adminToken));
    const row = list.rows[0];
    const href = registrationDetailPath(row.id); // what the Review button renders
    const url = new URL(href, "https://wetlab.example.org");
    const { id } = registrationIdFromUrl(url); // what the detail page reads
    expect(id).toBe(reg.id);
    expect((await details(id, adminToken)).body.registration.application_reference).toBe(reg.application_reference);
  });

  it("the admin notification email links to the same canonical page", async () => {
    const note = t.mailer.sent.find((m) => m.email_type === "ADMIN_NOTIFICATION" || m.subject.includes(reg.application_reference));
    expect(note.text).toContain(`https://wetlab.example.org/admin/registrations/view/?id=${reg.id}`);
    expect(note.text).not.toMatch(new RegExp(`/admin/registrations/${reg.id}`));
  });
});

describe("access control", () => {
  it("unauthenticated requests are refused (401) and reveal nothing", async () => {
    for (const extra of ["", "&reveal=1"]) {
      const res = await details(reg.id, undefined, extra);
      expect(res.status).toBe(401);
      expect(JSON.stringify(res.body)).not.toContain("Synthetic Detail");
    }
  });

  it("an expired or forged session is refused (401)", async () => {
    expect((await details(reg.id, "expired-token-000000000000000000")).status).toBe(401);
  });

  it("a signed-in user who is not an administrator is refused (403)", async () => {
    const { token } = await t.loginNonAdmin();
    for (const extra of ["", "&reveal=1"]) {
      const res = await details(reg.id, token, extra);
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain("Synthetic Detail");
    }
  });

  it("an inactive administrator is refused (403)", async () => {
    const { token } = await t.login({ email: "inactive.admin@example.org", name: "Inactive Admin", active: false });
    const res = await details(reg.id, token);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain("Synthetic Detail");
  });
});

describe("sensitive fields", () => {
  it("CNIC and PMDC are masked by default: not in the response at all", async () => {
    const { body } = await details(reg.id, adminToken);
    expect(body.sensitive).toEqual({ revealed: false });
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(input.cnic);
    expect(raw).not.toContain(input.cnic.replace(/-/g, ""));
    expect(raw).not.toContain(input.pmdc_number);
    expect(raw).not.toMatch(/encrypted_cnic|encrypted_pmdc|lookup_hash|v1:/);
  });

  it("the authorised reveal still works and is logged", async () => {
    const before = Number((await t.pg.query("select count(*) from admin_activity_logs where action = 'registration.reveal_sensitive' and entity_id = $1", [reg.id])).rows[0].count);
    const { status, body } = await details(reg.id, adminToken, "&reveal=1");
    expect(status).toBe(200);
    expect(body.sensitive).toMatchObject({ revealed: true, cnic: input.cnic, pmdc_number: input.pmdc_number.toUpperCase() });
    const after = Number((await t.pg.query("select count(*) from admin_activity_logs where action = 'registration.reveal_sensitive' and entity_id = $1", [reg.id])).rows[0].count);
    expect(after).toBe(before + 1);
  });
});

describe("not-found and invalid ids", () => {
  it.each(["not-a-uuid", "", "1' or '1'='1", "e60816c6-e5fa-4619-9028-19dbfabebf6", `${"e60816c6-e5fa-4619-9028-19dbfabebf6e"}/../x`])("invalid id %j → 400 INVALID_ID", async (bad) => {
    const res = await details(bad, adminToken);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_ID");
  });

  it("a well-formed id that does not exist → 404 NOT_FOUND", async () => {
    const res = await details("e60816c6-e5fa-4619-9028-19dbfabebf6e", adminToken);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});

describe("existing workflow unaffected", () => {
  it("approval from the detail page flow still works and is visible in the details", async () => {
    const ap = await call(admin.adminApproveRegistration, jsonRequest("/api/admin-approve-registration", "POST", { id: reg.id }, adminToken));
    expect(ap.status).toBe(200);
    const { body } = await details(reg.id, adminToken);
    expect(body.registration.status).toBe("APPROVED");
    expect(body.registration.registration_number).toBe(ap.body.registration_number);
    expect(body.emails.some((e) => e.email_type === "CONFIRMATION" && e.delivery_status === "draft")).toBe(true);
  });
});

describe("admin notification recipients (configurable, no default)", () => {
  it("with NO recipients configured, the participant never receives the admin notification", async () => {
    const t2 = await createTestContext();
    t2.deps.env = { ...t2.deps.env, adminNotificationEmails: [] };
    const w = await workshopBySlug(t2.pg, "suturing-on-silicon-pads");
    const body = validRegistration(w.id, { email: "synthetic.norecipient@example.org", full_name: "Synthetic Norecipient" });
    const res = await pub.submitRegistration(jsonRequest("/api/submit-registration", "POST", body), t2.deps, ctx());
    expect(res.status).toBe(201);
    const types = t2.mailer.sent.map((m) => m.subject);
    expect(t2.mailer.sent).toHaveLength(1); // acknowledgement only
    expect(types[0]).toMatch(/Registration Received/);
    expect(t2.mailer.sent.every((m) => !/New registration/.test(m.subject))).toBe(true);
    const logs = await t2.pg.query("select email_type from email_logs");
    expect(logs.rows.map((r) => r.email_type)).toEqual(["ACKNOWLEDGEMENT"]);
    expect(t2.logs.some((l) => /Admin notification not sent: no recipients/.test(l.msg))).toBe(true);
  });

  it("Admin → Settings recipients take precedence over the environment variable", async () => {
    const t3 = await createTestContext();
    t3.deps.env = { ...t3.deps.env, adminNotificationEmails: [] };
    await t3.pg.query(`update app_settings set value = jsonb_set(value, '{admin_emails}', '["wetlab.office@nishtar-example.pk"]') where key = 'notifications'`);
    const w = await workshopBySlug(t3.pg, "suturing-on-silicon-pads");
    await pub.submitRegistration(jsonRequest("/api/submit-registration", "POST", validRegistration(w.id, { email: "synthetic.settings@example.org" })), t3.deps, ctx());
    const note = t3.mailer.sent.find((m) => /New registration/.test(m.subject));
    expect(note.to).toEqual(["wetlab.office@nishtar-example.pk"]);
  });

  it("sendTemplatedEmail refuses an ADMIN_NOTIFICATION without explicit recipients", async () => {
    const { sendTemplatedEmail } = await import("../../server/lib/email.mjs");
    await expect(sendTemplatedEmail(t.deps, { type: "ADMIN_NOTIFICATION", registrationId: reg.id, recipient: "", idempotencyKey: "x" })).rejects.toThrow(/explicit recipients/);
  });
});

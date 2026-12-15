/**
 * End-to-end workflow through the real HTTP handlers + real SQL:
 * public registration → emails → admin login → approval → editable
 * confirmation email → failure/retry → cancellation → waitlist → exports.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { createTestContext, ctx, jsonRequest, getRequest, validRegistration } from "../helpers/deps.mjs";
import { workshopBySlug } from "../helpers/db.mjs";
import { decryptField } from "../../server/lib/crypto.mjs";
import { encryptionKeys } from "../../server/lib/env.mjs";
import * as pub from "../../server/handlers/public.mjs";
import * as admin from "../../server/handlers/admin.mjs";
import { processEmailQueue } from "../../server/handlers/scheduled.mjs";

let t, squint, suturing, eyelid, adminToken, adminId;

const submitReq = (body) => jsonRequest("/api/submit-registration", "POST", body);

async function submit(body, context = ctx()) {
  const res = await pub.submitRegistration(submitReq(body), t.deps, context);
  return { res, body: await res.json() };
}

async function call(handler, req) {
  const res = await handler(req, t.deps, ctx());
  const type = res.headers.get("content-type") || "";
  return { res, status: res.status, body: type.includes("json") ? await res.json() : await res.text() };
}

async function regByEmail(email) {
  const r = await t.pg.query("select * from registrations where email = $1", [email]);
  return r.rows[0];
}

beforeAll(async () => {
  t = await createTestContext();
  squint = await workshopBySlug(t.pg, "squint-station");
  suturing = await workshopBySlug(t.pg, "suturing-on-silicon-pads");
  eyelid = await workshopBySlug(t.pg, "eyelid-laceration-and-defect-repair");
  ({ token: adminToken, adminId } = await t.login({ email: "owl-admin@example.org", name: "Dr Admin" }));
});

describe("public registration", () => {
  it("accepts a valid registration, stores it PENDING and encrypted, and sends both emails", async () => {
    const input = validRegistration(squint.id, { email: "ayesha@example.org" });
    const { res, body } = await submit(input);
    expect(res.status).toBe(201);
    expect(body.ok).toBe(true);
    expect(body.message).toMatch(/does not confirm a seat/);

    const row = await regByEmail("ayesha@example.org");
    expect(row.status).toBe("PENDING");
    expect(row.application_reference).toMatch(/^OWT-\d{4}-\d{5}$/);
    // Field-level encryption: no plaintext CNIC/PMDC anywhere in the row.
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain(input.cnic);
    expect(serialized).not.toContain(input.pmdc_number);
    const cnicKeys = encryptionKeys(t.deps.env, "cnic").all;
    const pmdcKeys = encryptionKeys(t.deps.env, "pmdc").all;
    expect(decryptField(row.encrypted_cnic, "cnic", cnicKeys)).toBe(input.cnic);
    expect(decryptField(row.encrypted_pmdc_number, "pmdc", pmdcKeys)).toBe(input.pmdc_number);
    // Separate keys: neither key can decrypt the other field.
    expect(() => decryptField(row.encrypted_pmdc_number, "pmdc", cnicKeys)).toThrow();
    expect(() => decryptField(row.encrypted_cnic, "cnic", pmdcKeys)).toThrow();

    // 7. Automatic acknowledgement
    const ack = t.mailer.sent.find((m) => m.subject === "Ophthalmic Wet Lab – Registration Received");
    expect(ack.to).toEqual(["ayesha@example.org"]);
    expect(ack.text).toContain("Dear Ayesha Khan,");
    expect(ack.text).toContain(`Application Reference: ${row.application_reference}`);
    expect(ack.text).toContain("Selected Workshop: Squint Station");
    expect(ack.text).toContain("this acknowledgement does not confirm your seat");

    // 8. Administrator notification
    const note = t.mailer.sent.find((m) => m.to.includes("principal.nmc@nmu.edu.pk"));
    expect(note.subject).toContain(row.application_reference);
    for (const s of ["Ayesha Khan", "Resident", "Nishtar Hospital, Multan", "Squint Station", "ayesha@example.org", "03001234567",
      `https://wetlab.example.org/admin/registrations/view/?id=${row.id}`]) {
      expect(note.text).toContain(s);
    }

    // Never any CNIC / PMDC in any email.
    for (const m of t.mailer.sent) {
      expect(m.text + m.html).not.toContain(input.cnic);
      expect(m.text + m.html).not.toContain(input.pmdc_number);
    }
    const logs = await t.pg.query("select email_type, delivery_status from email_logs where registration_id = $1 order by email_type", [row.id]);
    expect(logs.rows).toEqual([
      { email_type: "ACKNOWLEDGEMENT", delivery_status: "sent" },
      { email_type: "ADMIN_NOTIFICATION", delivery_status: "sent" },
    ]);
  });

  it("returns field errors for missing fields, invalid CNIC, missing PMDC and invalid email", async () => {
    const { res, body } = await submit({ workshop_id: squint.id });
    expect(res.status).toBe(422);
    expect(Object.keys(body.error.fields)).toEqual(expect.arrayContaining(["full_name", "cnic", "pmdc_number", "email", "declaration_accepted"]));

    const bad = await submit(validRegistration(squint.id, { cnic: "12345-12-1", pmdc_number: "", email: "not-an-email" }));
    expect(bad.res.status).toBe(422);
    expect(bad.body.error.fields.cnic).toMatch(/13-digit/);
    expect(bad.body.error.fields.pmdc_number).toMatch(/required/);
    expect(bad.body.error.fields.email).toMatch(/valid email/);
  });

  it("ignores frontend-supplied status / registration number / capacity", async () => {
    const input = validRegistration(suturing.id, { status: "APPROVED", registration_number: "OWL-HACK", capacity: 999, email: "sneaky@example.org" });
    const { res } = await submit(input);
    expect(res.status).toBe(201);
    const row = await regByEmail("sneaky@example.org");
    expect(row.status).toBe("PENDING");
    expect(row.registration_number).toBeNull();
    const ws = await workshopBySlug(t.pg, "suturing-on-silicon-pads");
    expect(ws.capacity).toBe(16);
  });

  it("handles duplicates without revealing them, and notifies the email on file", async () => {
    const original = validRegistration(eyelid.id, { email: "original@example.org" });
    await submit(original);
    const before = await t.pg.query("select count(*)::int c from registrations");
    t.mailer.sent.length = 0;

    // Same CNIC, different email (could be someone probing).
    const probe = await submit({ ...validRegistration(eyelid.id), cnic: original.cnic, email: "attacker@example.org" });
    expect(probe.res.status).toBe(201);
    expect(probe.body).toEqual(pub.submissionAccepted(t.deps)); // identical to a new submission

    const after = await t.pg.query("select count(*)::int c from registrations");
    expect(after.rows[0].c).toBe(before.rows[0].c);
    expect(t.mailer.sent).toHaveLength(1);
    expect(t.mailer.sent[0].to).toEqual(["original@example.org"]);
    expect(t.mailer.sent[0].subject).toContain("Duplicate");
    expect(t.mailer.sent.some((m) => m.to.includes("attacker@example.org"))).toBe(false);

    // Same PMDC → also duplicate.
    const dupPmdc = await submit({ ...validRegistration(eyelid.id), pmdc_number: original.pmdc_number });
    expect(dupPmdc.body).toEqual(pub.submissionAccepted(t.deps));
    expect((await t.pg.query("select count(*)::int c from registrations")).rows[0].c).toBe(before.rows[0].c);
  });

  it("silently drops honeypot submissions", async () => {
    const before = (await t.pg.query("select count(*)::int c from registrations")).rows[0].c;
    const { res } = await submit({ ...validRegistration(suturing.id), website: "http://spam" });
    expect(res.status).toBe(201);
    expect((await t.pg.query("select count(*)::int c from registrations")).rows[0].c).toBe(before);
  });

  it("rate-limits repeated submissions from one network", async () => {
    const context = { ip: "203.0.113.9" };
    const statuses = [];
    for (let i = 0; i < pub.SUBMIT_RATE_LIMIT.perHour + 1; i += 1) {
      statuses.push((await submit(validRegistration(suturing.id), context)).res.status);
    }
    expect(statuses.slice(0, -1).every((s) => s === 201)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    const stored = await t.pg.query("select bucket from rate_limits");
    expect(stored.rows.some((r) => r.bucket.includes("203.0.113.9"))).toBe(false);
  });

  it("rejects non-JSON and wrong methods", async () => {
    const r1 = await pub.submitRegistration(new Request("https://x/api/submit-registration", { method: "POST", body: "a=b" }), t.deps, ctx());
    expect(r1.status).toBe(415);
    const r2 = await pub.submitRegistration(getRequest("/api/submit-registration"), t.deps, ctx());
    expect(r2.status).toBe(405);
  });
});

describe("public availability privacy", () => {
  it("returns aggregate figures only", async () => {
    const { status, body } = await call(pub.getWorkshopAvailability, getRequest("/api/get-workshop-availability"));
    expect(status).toBe(200);
    expect(body.workshops).toHaveLength(3);
    for (const w of body.workshops) {
      expect(Object.keys(w).sort()).toEqual(["approved", "capacity", "description", "id", "name", "remaining", "slug", "status"]);
    }
    const raw = JSON.stringify(body);
    expect(raw).not.toMatch(/@example\.org|Ayesha|OWT-|0300/);
    expect(body.eligibility).toHaveProperty("pmdc_pattern");
  });
});

describe("admin authentication and authorisation", () => {
  const protectedCalls = () => [
    [admin.adminDashboard, getRequest("/api/admin-dashboard")],
    [admin.adminListRegistrations, getRequest("/api/admin-list-registrations")],
    [admin.getRegistrationDetails, getRequest(`/api/get-registration-details?id=${squint.id}`)],
    [admin.adminApproveRegistration, jsonRequest("/api/admin-approve-registration", "POST", { id: squint.id })],
    [admin.adminExportRegistrations, getRequest("/api/admin-export-registrations")],
    [admin.adminUpdateWorkshop, jsonRequest("/api/admin-update-workshop", "PATCH", { id: squint.id, capacity: 100 })],
  ];

  it("rejects requests without a session (401)", async () => {
    for (const [handler, req] of protectedCalls()) expect((await call(handler, req)).status).toBe(401);
  });

  it("rejects a forged/expired token (401)", async () => {
    const res = await call(admin.adminDashboard, getRequest("/api/admin-dashboard", "forged-token-1234567890abcdef"));
    expect(res.status).toBe(401);
  });

  it("rejects signed-in users who are not administrators (403)", async () => {
    const { token } = await t.loginNonAdmin();
    for (const [handler] of protectedCalls()) {
      const res = await call(handler, getRequest("/api/x", token));
      expect([403, 405]).toContain(res.status);
    }
    expect((await call(admin.adminDashboard, getRequest("/api/admin-dashboard", token))).status).toBe(403);
  });

  it("rejects deactivated administrators (403)", async () => {
    const { token } = await t.login({ email: "former@example.org", active: false });
    expect((await call(admin.adminMe, getRequest("/api/admin-me", token))).status).toBe(403);
  });

  it("EVERY exported admin handler requires a session (401) and an admin role (403)", async () => {
    const handlers = Object.entries(admin).filter(([name, fn]) => typeof fn === "function" && name.startsWith("admin") || name === "getRegistrationDetails");
    const handlerFns = handlers.filter(([name]) => !["parseFilters", "statusChangeHandler"].includes(name));
    expect(handlerFns.length).toBe(19); // = admin functions in netlify/functions (22 API - 3 public)
    const { token: userToken } = await t.loginNonAdmin();
    const methodsFor = ["GET", "POST", "PATCH"];
    for (const [name, fn] of handlerFns) {
      // Find a method the handler accepts (others give 405 before auth).
      let checked = false;
      for (const method of methodsFor) {
        const body = method === "GET" ? undefined : { id: squint.id };
        const anon = await fn(method === "GET" ? getRequest("/api/x") : jsonRequest("/api/x", method, body), t.deps, ctx());
        if (anon.status === 405) continue;
        expect(anon.status, `${name} ${method} without session`).toBe(401);
        const user = await fn(method === "GET" ? getRequest("/api/x", userToken) : jsonRequest("/api/x", method, body, userToken), t.deps, ctx());
        expect(user.status, `${name} ${method} as non-admin`).toBe(403);
        checked = true;
      }
      expect(checked, `${name} accepted no method`).toBe(true);
    }
  });

  it("accepts a valid administrator session", async () => {
    const { status, body } = await call(admin.adminMe, getRequest("/api/admin-me", adminToken));
    expect(status).toBe(200);
    expect(body.admin).toMatchObject({ full_name: "Dr Admin", role: "ADMIN" });
  });
});

describe("approval workflow with editable confirmation email", () => {
  let reg;

  beforeAll(async () => {
    t.mailer.sent.length = 0;
    await submit(validRegistration(squint.id, { email: "approve-me@example.org", full_name: "Bilal Ahmed" }));
    reg = await regByEmail("approve-me@example.org");
  });

  it("lists registrations with filters and search", async () => {
    const { body } = await call(admin.adminListRegistrations, getRequest(`/api/admin-list-registrations?search=Bilal&workshop_id=${squint.id}&status=PENDING`, adminToken));
    expect(body.total).toBe(1);
    expect(body.rows[0]).toMatchObject({ full_name: "Bilal Ahmed", workshop_name: "Squint Station", status: "PENDING" });
    expect(JSON.stringify(body)).not.toMatch(/encrypted|lookup_hash/);
    const bad = await call(admin.adminListRegistrations, getRequest("/api/admin-list-registrations?status=HACKED", adminToken));
    expect(bad.status).toBe(400);
  });

  it("details hide CNIC/PMDC by default and reveal them only on an explicit, logged request", async () => {
    const hidden = await call(admin.getRegistrationDetails, getRequest(`/api/get-registration-details?id=${reg.id}`, adminToken));
    expect(hidden.status).toBe(200);
    expect(hidden.body.sensitive).toEqual({ revealed: false });
    expect(JSON.stringify(hidden.body)).not.toMatch(/encrypted_cnic|encrypted_pmdc|v1:/);

    const shown = await call(admin.getRegistrationDetails, getRequest(`/api/get-registration-details?id=${reg.id}&reveal=1`, adminToken));
    expect(shown.body.sensitive.revealed).toBe(true);
    expect(shown.body.sensitive.cnic).toMatch(/^\d{5}-\d{7}-\d$/);
    const log = await t.pg.query("select * from admin_activity_logs where action = 'registration.reveal_sensitive' and entity_id = $1", [reg.id]);
    expect(log.rows).toHaveLength(1);
    expect(JSON.stringify(log.rows[0])).not.toContain(shown.body.sensitive.cnic);
  });

  it("approves and returns a confirmation draft; nothing is sent automatically", async () => {
    const before = t.mailer.sent.length;
    const { status, body } = await call(admin.adminApproveRegistration, jsonRequest("/api/admin-approve-registration", "POST", { id: reg.id }, adminToken));
    expect(status).toBe(200);
    expect(body.registration_number).toMatch(/^OWL-/);
    expect(body.email_log_id).toBeTruthy();
    expect(t.mailer.sent.length).toBe(before); // approval ≠ email delivery
  });

  it("email failure does NOT undo approval or release the seat, and can be retried", async () => {
    const details = await call(admin.getRegistrationDetails, getRequest(`/api/get-registration-details?id=${reg.id}`, adminToken));
    const draft = details.body.emails.find((e) => e.email_type === "CONFIRMATION" && e.delivery_status === "draft");
    expect(draft.subject).toBe("Ophthalmic Wet Lab – Registration Confirmed");

    t.mailer.failNext = 1;
    const fail = await call(admin.adminSendEmail, jsonRequest("/api/admin-send-email", "POST", {
      action: "send",
      email_log_id: draft.id,
      subject: "Ophthalmic Wet Lab – Registration Confirmed (Squint Station)",
      body_text: draft.body_text,
      additional_instructions: "Please arrive at Ward 15 by 8:30 AM.",
    }, adminToken));
    expect(fail.status).toBe(200);
    expect(fail.body.delivered).toBe(false);
    expect(fail.body.email.delivery_status).toBe("failed");
    expect(fail.body.email.error_message).toMatch(/503/);

    const row = await regByEmail("approve-me@example.org");
    expect(row.status).toBe("APPROVED");
    expect(row.registration_number).toBeTruthy();

    // 19. Retry (edits were preserved on the outbox row)
    const retry = await call(admin.adminSendEmail, jsonRequest("/api/admin-send-email", "POST", { action: "send", email_log_id: draft.id }, adminToken));
    expect(retry.body.delivered).toBe(true);
    const sent = t.mailer.sent.at(-1);
    expect(sent.subject).toBe("Ophthalmic Wet Lab – Registration Confirmed (Squint Station)");
    expect(sent.text).toContain(`Registration Number: ${row.registration_number}`);
    expect(sent.text).toContain("Additional instructions:\nPlease arrive at Ward 15 by 8:30 AM.");
    expect(sent.to).toEqual(["approve-me@example.org"]);

    // Idempotency: the same email cannot be sent twice.
    const again = await call(admin.adminSendEmail, jsonRequest("/api/admin-send-email", "POST", { action: "send", email_log_id: draft.id }, adminToken));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("EMAIL_ALREADY_SENT");
  });

  it("composes a custom email idempotently (double-click safe) to the participant only", async () => {
    const requestId = "6f1b0c1e-8a0e-4d5e-9f3c-2b7a1c0d9e88";
    const payload = { action: "compose", registration_id: reg.id, client_request_id: requestId, email_type: "CUSTOM",
      subject: "Venue update", body_text: "Dear Bilal,\n\nThe venue is Ward 15.\n\nRegards,\n\nTeam", recipient: "evil@example.org" };
    const before = t.mailer.sent.length;
    const [a, b] = await Promise.all([
      call(admin.adminSendEmail, jsonRequest("/api/admin-send-email", "POST", payload, adminToken)),
      call(admin.adminSendEmail, jsonRequest("/api/admin-send-email", "POST", payload, adminToken)),
    ]);
    expect(t.mailer.sent.length - before).toBe(1);
    // One request sends; the other either sees it already sent (200) or in progress (409).
    for (const r of [a, b]) expect([200, 409]).toContain(r.status);
    expect([a, b].some((r) => r.status === 200 && r.body.delivered)).toBe(true);
    const rows = await t.pg.query("select count(*)::int c from email_logs where idempotency_key like $1", [`%req:${requestId}`]);
    expect(rows.rows[0].c).toBe(1);
    expect(t.mailer.sent.at(-1).to).toEqual(["approve-me@example.org"]);
  });

  it("records fee payments independently of approval", async () => {
    const paid = await call(admin.adminUpdatePayment, jsonRequest("/api/admin-update-payment", "POST",
      { registration_id: reg.id, payment_status: "PAID", amount: "3000", payment_reference: "TXN-1", remarks: "Bank transfer" }, adminToken));
    expect(paid.status).toBe(200);
    expect(paid.body.payment).toMatchObject({ payment_status: "PAID", payment_reference: "TXN-1" });
    const unpaid = await call(admin.adminUpdatePayment, jsonRequest("/api/admin-update-payment", "POST", { registration_id: reg.id, payment_status: "UNPAID" }, adminToken));
    expect(unpaid.body.payment.payment_status).toBe("UNPAID");
    expect((await regByEmail("approve-me@example.org")).status).toBe("APPROVED");
  });

  it("edits participant details, re-encrypting a corrected CNIC", async () => {
    const res = await call(admin.adminUpdateRegistration, jsonRequest("/api/admin-update-registration", "PATCH",
      { id: reg.id, changes: { institution: "Mayo Hospital, Lahore", cnic: "35202-7654321-9", admin_remarks: "Corrected CNIC by phone" } }, adminToken));
    expect(res.status).toBe(200);
    const row = await regByEmail("approve-me@example.org");
    expect(row.institution).toBe("Mayo Hospital, Lahore");
    expect(decryptField(row.encrypted_cnic, "cnic", encryptionKeys(t.deps.env, "cnic").all)).toBe("35202-7654321-9");
    const log = await t.pg.query("select details from admin_activity_logs where action = 'registration.update' and entity_id = $1", [reg.id]);
    expect(JSON.stringify(log.rows)).not.toContain("35202-7654321-9");

    const forbidden = await call(admin.adminUpdateRegistration, jsonRequest("/api/admin-update-registration", "PATCH",
      { id: reg.id, changes: { status: "PENDING" } }, adminToken));
    expect(forbidden.status).toBe(422);
  });
});

describe("capacity, overbooking, waitlist and cancellation via the API", () => {
  it("fills Squint Station, refuses overbooking, waitlists, then promotes after a cancellation", async () => {
    const ws = await workshopBySlug(t.pg, "squint-station");
    // Create applications while seats remain (pending doesn't consume seats).
    const emails = [];
    for (let i = 0; i < 5; i += 1) {
      const email = `squint${i}@example.org`;
      emails.push(email);
      expect((await submit(validRegistration(ws.id, { email }))).res.status).toBe(201);
    }
    const ids = [];
    for (const e of emails) ids.push((await regByEmail(e)).id);

    const approveRes = [];
    for (const id of ids) {
      approveRes.push(await call(admin.adminApproveRegistration, jsonRequest("/api/admin-approve-registration", "POST", { id }, adminToken)));
    }
    // 1 already approved earlier in this file + 3 more = capacity 4.
    expect(approveRes.filter((r) => r.status === 200)).toHaveLength(3);
    const blocked = approveRes.filter((r) => r.status === 409);
    expect(blocked).toHaveLength(2);
    expect(blocked[0].body.error.code).toBe("CAPACITY_FULL");
    expect(blocked[0].body.error.message).toMatch(/waitlist/);

    const avail = await call(pub.getWorkshopAvailability, getRequest("/api/get-workshop-availability"));
    expect(avail.body.workshops.find((w) => w.id === ws.id)).toMatchObject({ approved: 4, remaining: 0, status: "FULL" });

    // Public form cannot select a FULL workshop.
    const fullSubmit = await submit(validRegistration(ws.id));
    expect(fullSubmit.res.status).toBe(409);
    expect(fullSubmit.body.error.code).toBe("WORKSHOP_FULL");

    // 16. Waitlist placement
    const waitId = ids[3];
    const wl = await call(admin.adminWaitlistRegistration, jsonRequest("/api/admin-waitlist-registration", "POST", { id: waitId, remarks: "Full" }, adminToken));
    expect(wl.status).toBe(200);
    expect(wl.body.email_type).toBe("WAITLIST");

    // 17. Cancellation releases the seat
    const cancelId = approveRes.findIndex((r) => r.status === 200);
    const cancel = await call(admin.adminCancelRegistration, jsonRequest("/api/admin-cancel-registration", "POST", { id: ids[cancelId] }, adminToken));
    expect(cancel.body.seat_released).toBe(true);
    const after = await call(pub.getWorkshopAvailability, getRequest("/api/get-workshop-availability"));
    expect(after.body.workshops.find((w) => w.id === ws.id)).toMatchObject({ approved: 3, remaining: 1 });

    // Waitlisted participant is NOT auto-confirmed; admin promotes.
    expect((await t.pg.query("select status from registrations where id = $1", [waitId])).rows[0].status).toBe("WAITLISTED");
    const promote = await call(admin.adminApproveRegistration, jsonRequest("/api/admin-approve-registration", "POST", { id: waitId }, adminToken));
    expect(promote.status).toBe(200);
    expect(promote.body.email_type).toBe("WAITLIST_PROMOTION");
  });

  it("renders editable templates for rejection / waitlist / cancellation", async () => {
    const row = await regByEmail("squint4@example.org");
    for (const type of ["REJECTION", "WAITLIST", "CANCELLATION", "WAITLIST_PROMOTION"]) {
      const res = await call(admin.adminEmailTemplate, getRequest(`/api/admin-email-template?registration_id=${row.id}&type=${type}`, adminToken));
      expect(res.status).toBe(200);
      expect(res.body.body_text).toContain("Dear Ayesha Khan");
      expect(res.body.body_text).not.toMatch(/\{\{/);
    }
  });
});

describe("workshop management", () => {
  it("edits name, capacity and open/closed state; validates input", async () => {
    const ok = await call(admin.adminUpdateWorkshop, jsonRequest("/api/admin-update-workshop", "PATCH",
      { id: eyelid.id, capacity: 10, registration_open: false }, adminToken));
    expect(ok.status).toBe(200);
    expect(ok.body.workshop).toMatchObject({ capacity: 10, registration_open: false });
    const avail = await call(pub.getWorkshopAvailability, getRequest("/api/get-workshop-availability"));
    expect(avail.body.workshops.find((w) => w.id === eyelid.id).status).toBe("CLOSED");
    const closedSubmit = await submit(validRegistration(eyelid.id));
    expect(closedSubmit.body.error.code).toBe("WORKSHOP_CLOSED");

    const bad = await call(admin.adminUpdateWorkshop, jsonRequest("/api/admin-update-workshop", "PATCH", { id: eyelid.id, capacity: -1 }, adminToken));
    expect(bad.status).toBe(422);
    await call(admin.adminUpdateWorkshop, jsonRequest("/api/admin-update-workshop", "PATCH", { id: eyelid.id, capacity: 8, registration_open: true }, adminToken));
  });
});

describe("reports", () => {
  it("exports CSV without CNIC or PMDC numbers and with filters", async () => {
    const res = await admin.adminExportRegistrations(getRequest(`/api/admin-export-registrations?workshop_id=${squint.id}`, adminToken), t.deps, ctx());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename=".+\.csv"/);
    const csv = await res.text();
    const header = csv.replace("﻿", "").split("\r\n")[0];
    expect(header).toBe("Registration Number,Application Reference,Participant Name,Institution,Designation,Year of Training,Workshop,Mobile Number,Email,Status,Fee Status,Submitted At (UTC)");
    expect(csv).toContain("Squint Station");
    expect(csv).not.toContain("Suturing on Silicon Pads");
    expect(csv).not.toMatch(/\d{5}-\d{7}-\d/); // no CNIC
    expect(csv).not.toMatch(/CNIC|PMDC|v1:/i);
    const exportLog = await t.pg.query("select count(*)::int c from admin_activity_logs where action = 'registration.export'");
    expect(exportLog.rows[0].c).toBeGreaterThan(0);
  });

  it("dashboard statistics reflect the database", async () => {
    const { body } = await call(admin.adminDashboard, getRequest("/api/admin-dashboard", adminToken));
    const counts = await t.pg.query("select status, count(*)::int c from registrations group by status");
    const map = Object.fromEntries(counts.rows.map((r) => [r.status, r.c]));
    expect(body.stats.counts.pending).toBe(map.PENDING || 0);
    expect(body.stats.counts.approved).toBe(map.APPROVED || 0);
    expect(body.stats.confirmed_participants).toBe(map.APPROVED || 0);
    expect(body.stats.fully_booked_workshops).toBeGreaterThanOrEqual(1);
  });
});

describe("settings", () => {
  it("validates and saves settings and templates", async () => {
    const bad = await call(admin.adminSettings, jsonRequest("/api/admin-settings", "PATCH", { key: "reference_format", value: { application_prefix: "x", registration_prefix: "OWL", padding: 5 } }, adminToken));
    expect(bad.status).toBe(422);
    const ok = await call(admin.adminSettings, jsonRequest("/api/admin-settings", "PATCH", { key: "notifications", value: { admin_emails: ["Wetlab@Example.org"] } }, adminToken));
    expect(ok.status).toBe(200);
    expect(ok.body.settings.notifications.admin_emails).toEqual(["Wetlab@example.org"]);
    const tpl = await call(admin.adminSettings, jsonRequest("/api/admin-settings", "PATCH", { template: { email_type: "REJECTION", subject: "Update", body: "Dear {{participant_name}}" } }, adminToken));
    expect(tpl.status).toBe(200);
    // Restore notification default
    await call(admin.adminSettings, jsonRequest("/api/admin-settings", "PATCH", { key: "notifications", value: { admin_emails: [] } }, adminToken));
  });
});

describe("system email retries", () => {
  it("queues failed acknowledgements and the scheduled job delivers them later", async () => {
    t.mailer.failAll = true;
    const { res } = await submit(validRegistration(suturing.id, { email: "later@example.org" }));
    expect(res.status).toBe(201); // submission succeeds even when email is down
    const row = await regByEmail("later@example.org");
    const failed = await t.pg.query("select delivery_status from email_logs where registration_id = $1", [row.id]);
    expect(failed.rows.every((r) => r.delivery_status === "failed")).toBe(true);

    t.mailer.failAll = false;
    const summary = await processEmailQueue(t.deps);
    expect(summary.sent).toBeGreaterThanOrEqual(2);
    const sent = await t.pg.query("select delivery_status from email_logs where registration_id = $1", [row.id]);
    expect(sent.rows.every((r) => r.delivery_status === "sent")).toBe(true);
  });
});

describe("logging hygiene", () => {
  it("never logs CNIC or PMDC values", () => {
    const all = JSON.stringify(t.logs);
    expect(all).not.toMatch(/\d{5}-\d{7}-\d/);
    expect(all).not.toMatch(/\b1\d{4}-P\b/);
  });
});

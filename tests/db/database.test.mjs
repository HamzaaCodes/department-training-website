import { describe, it, expect, beforeAll } from "vitest";
import { createTestDb, pgRpcAdapter, createAdmin, workshopBySlug } from "../helpers/db.mjs";

let pg, db, adminId, squint, suturing, eyelid;
let n = 0;

function hash(i, salt) {
  return (salt + String(i)).padStart(64, "0").slice(-64).replace(/[^0-9a-f]/g, "a");
}

async function submit(workshopId, overrides = {}) {
  n += 1;
  const { data, error } = await db.rpc("submit_registration", {
    p_data: {
      workshop_id: workshopId,
      full_name: `Participant ${n}`,
      father_name: "Father Name",
      id_document_type: "CNIC",
      encrypted_cnic: "v1:iv:tag:ct",
      cnic_lookup_hash: hash(n, "c"),
      encrypted_pmdc_number: "v1:iv:tag:ct",
      pmdc_lookup_hash: hash(n, "d"),
      designation: "RESIDENT",
      training_year: "Year 1",
      institution: "Nishtar Hospital",
      mobile_number: "03001234567",
      email: `p${n}@example.org`,
      phaco_experience: "NONE",
      cases_performed: null,
      learning_expectations: "Learn",
      declaration_accepted: true,
      ...overrides,
    },
  });
  if (error) throw new Error(error.message);
  return data;
}

async function approve(id) {
  return db.rpc("approve_registration", { p_registration_id: id, p_admin_id: adminId, p_remarks: null });
}

async function setStatus(id, status) {
  return db.rpc("change_registration_status", { p_registration_id: id, p_new_status: status, p_admin_id: adminId, p_remarks: "test" });
}

async function approvedCount(workshopId) {
  const r = await pg.query("select count(*)::int as c from registrations where workshop_id = $1 and status = 'APPROVED'", [workshopId]);
  return r.rows[0].c;
}

beforeAll(async () => {
  pg = await createTestDb();
  db = pgRpcAdapter(pg);
  ({ adminId } = await createAdmin(pg));
  squint = await workshopBySlug(pg, "squint-station");
  suturing = await workshopBySlug(pg, "suturing-on-silicon-pads");
  eyelid = await workshopBySlug(pg, "eyelid-laceration-and-defect-repair");
});

describe("seed data", () => {
  it("creates the three workshops with the configured capacities (total 28)", async () => {
    expect(suturing.name).toBe("Suturing on Silicon Pads");
    expect(suturing.capacity).toBe(16);
    expect(squint.name).toBe("Squint Station");
    expect(squint.capacity).toBe(4);
    expect(eyelid.name).toBe("Primary Eyelid Laceration and Eyelid Defect Repair");
    expect(eyelid.capacity).toBe(8);
    const total = await pg.query("select sum(capacity)::int as t from workshops");
    expect(total.rows[0].t).toBe(28);
  });

  it("seeds every email template, including the exact acknowledgement/confirmation subjects", async () => {
    const t = await pg.query("select email_type, subject from email_templates order by email_type");
    const map = Object.fromEntries(t.rows.map((r) => [r.email_type, r.subject]));
    expect(map.ACKNOWLEDGEMENT).toBe("Ophthalmic Wet Lab – Registration Received");
    expect(map.CONFIRMATION).toBe("Ophthalmic Wet Lab – Registration Confirmed");
    for (const type of ["REJECTION", "WAITLIST", "WAITLIST_PROMOTION", "CANCELLATION", "ADMIN_NOTIFICATION", "DUPLICATE_NOTICE"]) {
      expect(map[type], type).toBeTruthy();
    }
  });
});

describe("submission", () => {
  it("creates a PENDING application with a human-readable reference and consumes no seat", async () => {
    const r = await submit(squint.id);
    expect(r.status).toBe("created");
    expect(r.application_reference).toMatch(/^OWT-\d{4}-\d{5}$/);
    const row = await pg.query("select status, registration_number from registrations where id = $1", [r.registration_id]);
    expect(row.rows[0]).toEqual({ status: "PENDING", registration_number: null });
    expect(await approvedCount(squint.id)).toBe(0);
    const hist = await pg.query("select new_status from registration_status_history where registration_id = $1", [r.registration_id]);
    expect(hist.rows.map((x) => x.new_status)).toEqual(["PENDING"]);
  });

  it("generates unique, sequential references", async () => {
    const a = await submit(suturing.id);
    const b = await submit(suturing.id);
    const na = Number(a.application_reference.split("-")[2]);
    const nb = Number(b.application_reference.split("-")[2]);
    expect(nb).toBe(na + 1);
  });

  it("detects duplicates by CNIC hash, PMDC hash and email within active applications", async () => {
    const first = await submit(eyelid.id, { cnic_lookup_hash: "e".repeat(64), pmdc_lookup_hash: "f".repeat(64), email: "dup@example.org" });
    expect(first.status).toBe("created");
    const byCnic = await submit(eyelid.id, { cnic_lookup_hash: "e".repeat(64) });
    const byPmdc = await submit(eyelid.id, { pmdc_lookup_hash: "f".repeat(64) });
    const byEmail = await submit(eyelid.id, { email: "DUP@example.org " });
    for (const d of [byCnic, byPmdc, byEmail]) {
      expect(d.status).toBe("duplicate");
      expect(d.existing_registration_id).toBe(first.registration_id);
    }
    // One active application per person across workshops (default policy).
    expect((await submit(squint.id, { cnic_lookup_hash: "e".repeat(64) })).status).toBe("duplicate");
  });

  it("enforces per-workshop uniqueness with database constraints too", async () => {
    const first = await submit(suturing.id, { cnic_lookup_hash: "1".repeat(64) });
    await expect(
      pg.query(
        `insert into registrations (application_reference, workshop_id, full_name, father_name, encrypted_cnic, cnic_lookup_hash,
          encrypted_pmdc_number, pmdc_lookup_hash, designation, training_year, institution, mobile_number, email,
          phaco_experience, declaration_accepted)
         values ('X-1', $1, 'Aa', 'Bb', 'v1:x', $2, 'v1:x', $3, 'RESIDENT', 'N/A', 'Inst', '03001234567', 'u@example.org', 'NONE', true)`,
        [suturing.id, "1".repeat(64), "9".repeat(64)]
      )
    ).rejects.toThrow(/unique/i);
    expect(first.status).toBe("created");
  });

  it("allows a new application after the previous one was rejected (repeat participation / corrections)", async () => {
    const first = await submit(suturing.id, { cnic_lookup_hash: "2".repeat(64) });
    expect((await setStatus(first.registration_id, "REJECTED")).error).toBeNull();
    expect((await submit(suturing.id, { cnic_lookup_hash: "2".repeat(64) })).status).toBe("created");
  });

  it("refuses closed, disabled and full workshops", async () => {
    await pg.query("update workshops set registration_open = false where id = $1", [eyelid.id]);
    await expect(submit(eyelid.id)).rejects.toThrow("WORKSHOP_CLOSED");
    await pg.query("update workshops set registration_open = true, enabled = false where id = $1", [eyelid.id]);
    await expect(submit(eyelid.id)).rejects.toThrow("WORKSHOP_NOT_FOUND");
    await pg.query("update workshops set enabled = true where id = $1", [eyelid.id]);
  });
});

describe("manual approval and seat management", () => {
  it("approves atomically, assigns a unique registration number and creates a confirmation draft", async () => {
    const r = await submit(squint.id);
    const { data, error } = await approve(r.registration_id);
    expect(error).toBeNull();
    expect(data.status).toBe("APPROVED");
    expect(data.registration_number).toMatch(/^OWL-\d{4}-\d{5}$/);
    expect(data.email_type).toBe("CONFIRMATION");
    const email = await pg.query("select delivery_status, subject, body_text, recipient from email_logs where id = $1", [data.email_log_id]);
    expect(email.rows[0].delivery_status).toBe("draft");
    expect(email.rows[0].subject).toBe("Ophthalmic Wet Lab – Registration Confirmed");
    expect(email.rows[0].body_text).toContain(`Registration Number: ${data.registration_number}`);
    expect(email.rows[0].body_text).toContain("Workshop: Squint Station");
    expect(email.rows[0].body_text).not.toMatch(/\{\{/);
  });

  it("never exceeds capacity: approval fails with CAPACITY_FULL once the workshop is full", async () => {
    // Squint Station capacity 4. One already approved above.
    const extra = [];
    for (let i = 0; i < 5; i += 1) extra.push(await submit(squint.id));
    const results = [];
    for (const r of extra) results.push(await approve(r.registration_id));
    expect(results.filter((x) => !x.error)).toHaveLength(3);
    const failures = results.filter((x) => x.error);
    expect(failures).toHaveLength(2);
    for (const f of failures) expect(f.error.message).toBe("CAPACITY_FULL");
    expect(await approvedCount(squint.id)).toBe(4);
  });

  it("handles concurrent approval attempts without overbooking", async () => {
    // Fire many approvals at once for the remaining seats of a fresh workshop.
    const { data: ws } = await db.rpc("admin_upsert_workshop", {
      p_admin_id: adminId, p_workshop_id: null, p_data: { slug: "concurrency-test", name: "Concurrency Test", capacity: 3 },
    });
    const apps = [];
    for (let i = 0; i < 10; i += 1) apps.push(await submit(ws.id));
    const results = await Promise.all(apps.map((a) => approve(a.registration_id)));
    expect(results.filter((x) => !x.error)).toHaveLength(3);
    expect(results.filter((x) => x.error?.message === "CAPACITY_FULL")).toHaveLength(7);
    expect(await approvedCount(ws.id)).toBe(3);
    const numbers = results.filter((x) => !x.error).map((x) => x.data.registration_number);
    expect(new Set(numbers).size).toBe(3);
  });

  it("shows FULL in public availability, aggregate data only", async () => {
    const { data } = await db.rpc("get_workshop_availability", {});
    const s = data.find((w) => w.id === squint.id);
    expect(s).toMatchObject({ capacity: 4, approved: 4, remaining: 0, status: "FULL" });
    const keys = new Set(data.flatMap((w) => Object.keys(w)));
    expect([...keys].sort()).toEqual(["approved", "capacity", "description", "id", "name", "remaining", "slug", "status"]);
  });

  it("waitlists, then releases a seat on cancellation and promotes the waitlisted applicant only on admin approval", async () => {
    const waiting = await submit(squint.id, {}).catch((e) => e);
    // Squint is FULL, so public submission is refused...
    expect(String(waiting.message)).toBe("WORKSHOP_FULL");
    // ...use a pending application created before it filled up instead.
    const pending = await pg.query("select id from registrations where workshop_id = $1 and status = 'PENDING' limit 1", [squint.id]);
    const wid = pending.rows[0].id;
    const wl = await setStatus(wid, "WAITLISTED");
    expect(wl.error).toBeNull();
    expect(wl.data.email_type).toBe("WAITLIST");

    const approvedRow = await pg.query("select id from registrations where workshop_id = $1 and status = 'APPROVED' limit 1", [squint.id]);
    const cancel = await setStatus(approvedRow.rows[0].id, "CANCELLED");
    expect(cancel.error).toBeNull();
    expect(cancel.data.seat_released).toBe(true);
    expect(cancel.data.email_type).toBe("CANCELLATION");
    expect(await approvedCount(squint.id)).toBe(3);

    // Still waitlisted until an admin approves.
    const still = await pg.query("select status from registrations where id = $1", [wid]);
    expect(still.rows[0].status).toBe("WAITLISTED");

    const promo = await approve(wid);
    expect(promo.error).toBeNull();
    expect(promo.data.email_type).toBe("WAITLIST_PROMOTION");
    expect(await approvedCount(squint.id)).toBe(4);
  });

  it("does not count rejected, cancelled or completed applications towards capacity", async () => {
    const counts = await pg.query(
      "select status, count(*)::int c from registrations where workshop_id = $1 group by status", [squint.id]);
    const approved = counts.rows.find((r) => r.status === "APPROVED")?.c;
    const { data } = await db.rpc("get_workshop_availability", {});
    expect(data.find((w) => w.id === squint.id).approved).toBe(approved);
  });

  it("rejects invalid status transitions", async () => {
    const r = await submit(suturing.id);
    expect((await setStatus(r.registration_id, "COMPLETED")).error.message).toBe("INVALID_STATUS_TRANSITION");
    expect((await setStatus(r.registration_id, "APPROVED")).error.message).toBe("INVALID_STATUS_TRANSITION");
    await approve(r.registration_id);
    expect((await approve(r.registration_id)).error.message).toBe("INVALID_STATUS_TRANSITION");
  });

  it("refuses approval into a disabled workshop", async () => {
    const r = await submit(eyelid.id);
    await pg.query("update workshops set enabled = false where id = $1", [eyelid.id]);
    expect((await approve(r.registration_id)).error.message).toBe("WORKSHOP_DISABLED");
    await pg.query("update workshops set enabled = true where id = $1", [eyelid.id]);
  });

  it("prevents lowering capacity below the approved count", async () => {
    const res = await db.rpc("admin_upsert_workshop", { p_admin_id: adminId, p_workshop_id: squint.id, p_data: { capacity: 2 } });
    expect(res.error.message).toBe("CAPACITY_BELOW_APPROVED");
    const ok = await db.rpc("admin_upsert_workshop", { p_admin_id: adminId, p_workshop_id: squint.id, p_data: { capacity: 5 } });
    expect(ok.error).toBeNull();
    expect(ok.data.capacity).toBe(5);
    await db.rpc("admin_upsert_workshop", { p_admin_id: adminId, p_workshop_id: squint.id, p_data: { capacity: 4 } });
  });

  it("moving an approved registration to a full workshop is refused", async () => {
    const r = await submit(eyelid.id);
    await approve(r.registration_id);
    const res = await db.rpc("admin_update_registration", {
      p_registration_id: r.registration_id, p_admin_id: adminId, p_changes: { workshop_id: squint.id },
    });
    expect(res.error.message).toBe("CAPACITY_FULL");
  });

  it("rejects actions by inactive or unknown administrators", async () => {
    const { adminId: inactive } = await createAdmin(pg, { email: "old@example.org", active: false });
    const r = await submit(suturing.id);
    const res = await db.rpc("approve_registration", { p_registration_id: r.registration_id, p_admin_id: inactive, p_remarks: null });
    expect(res.error.message).toBe("FORBIDDEN");
  });
});

describe("email outbox", () => {
  it("only one caller can claim an email for sending (duplicate-send protection)", async () => {
    const r = await submit(suturing.id);
    const { data } = await approve(r.registration_id);
    const [a, b] = await Promise.all([
      db.rpc("claim_email_for_sending", { p_email_id: data.email_log_id }),
      db.rpc("claim_email_for_sending", { p_email_id: data.email_log_id }),
    ]);
    expect([a, b].filter((x) => !x.error)).toHaveLength(1);
    expect([a, b].find((x) => x.error).error.message).toBe("EMAIL_SEND_IN_PROGRESS");
    await db.rpc("complete_email_send", { p_email_id: data.email_log_id, p_success: true, p_provider_message_id: "m1" });
    const again = await db.rpc("claim_email_for_sending", { p_email_id: data.email_log_id });
    expect(again.error.message).toBe("EMAIL_ALREADY_SENT");
  });
});

describe("row level security and privileges", () => {
  async function asRole(role, sub, fn) {
    await pg.exec(`set role ${role}`);
    if (sub) await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [sub]);
    try {
      return await fn();
    } finally {
      await pg.exec("reset role");
      await pg.query("select set_config('request.jwt.claim.sub', '', false)");
    }
  }

  it("anon cannot read any private table", async () => {
    for (const table of ["registrations", "admin_profiles", "email_logs", "payment_records", "registration_status_history", "app_settings"]) {
      await expect(asRole("anon", null, () => pg.query(`select * from public.${table} limit 1`)), table).rejects.toThrow(/permission denied/);
    }
  });

  it("anon and authenticated cannot execute business functions", async () => {
    await expect(asRole("anon", null, () => pg.query("select public.get_workshop_availability()"))).rejects.toThrow(/permission denied/);
    await expect(asRole("authenticated", null, () => pg.query("select public.approve_registration(gen_random_uuid(), gen_random_uuid(), null)"))).rejects.toThrow(/permission denied/);
    await expect(asRole("authenticated", null, () => pg.query("select public.submit_registration('{}'::jsonb)"))).rejects.toThrow(/permission denied/);
  });

  it("an authenticated non-admin sees no registrations", async () => {
    const u = await pg.query("insert into auth.users (email) values ('x@example.org') returning id");
    const rows = await asRole("authenticated", u.rows[0].id, () => pg.query("select id from public.registrations"));
    expect(rows.rows).toHaveLength(0);
  });

  it("an admin can read registrations but never the encrypted CNIC/PMDC columns or hashes", async () => {
    const { authUserId } = await createAdmin(pg, { email: "reader@example.org" });
    const rows = await asRole("authenticated", authUserId, () => pg.query("select id, full_name from public.registrations"));
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const col of ["encrypted_cnic", "encrypted_pmdc_number", "cnic_lookup_hash", "pmdc_lookup_hash"]) {
      await expect(asRole("authenticated", authUserId, () => pg.query(`select ${col} from public.registrations`)), col).rejects.toThrow(/permission denied/);
    }
    await expect(asRole("authenticated", authUserId, () => pg.query("update public.registrations set status = 'APPROVED'"))).rejects.toThrow(/permission denied/);
  });
});

describe("rate limiting and retention", () => {
  it("allows up to the limit within a window", async () => {
    const results = [];
    for (let i = 0; i < 4; i += 1) results.push((await db.rpc("check_rate_limit", { p_bucket: "t", p_limit: 3, p_window_seconds: 3600 })).data);
    expect(results).toEqual([true, true, true, false]);
  });

  it("purges registrations older than the retention period (not pending ones)", async () => {
    const old = await submit(suturing.id);
    const oldPending = await submit(eyelid.id);
    await setStatus(old.registration_id, "REJECTED");
    await pg.query("update registrations set submitted_at = now() - interval '800 days' where id in ($1, $2)", [old.registration_id, oldPending.registration_id]);
    const { data } = await db.rpc("purge_expired_data", {});
    expect(data.registrations_deleted).toBeGreaterThanOrEqual(1);
    const left = await pg.query("select id from registrations where id in ($1, $2)", [old.registration_id, oldPending.registration_id]);
    expect(left.rows.map((r) => r.id)).toEqual([oldPending.registration_id]);
    const hist = await pg.query("select count(*)::int c from registration_status_history where registration_id = $1", [old.registration_id]);
    expect(hist.rows[0].c).toBe(0);
  });
});

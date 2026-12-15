/**
 * TRUE concurrency test against a real PostgreSQL / Supabase database, using
 * many separate connections that call approve_registration simultaneously.
 *
 * Skipped unless DATABASE_URL is set. Run it against a LOCAL or STAGING
 * database that already has the migrations applied, e.g. with the Supabase CLI:
 *
 *   supabase start
 *   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:concurrency
 *
 * All rows it creates are removed afterwards. Never point it at production.
 */
import { describe, it, expect } from "vitest";
import pg from "pg";
import { createHash } from "node:crypto";

const hex64 = (text) => createHash("sha256").update(text).digest("hex");

const url = process.env.DATABASE_URL;
const suite = url ? describe : describe.skip;

// Hard guard: this test writes (and then deletes) rows. Never production.
const PRODUCTION_PROJECT_REF = "kguoybpndzfuvmbhkrjm";
if (url && url.includes(PRODUCTION_PROJECT_REF)) throw new Error("Refusing to run the concurrency test against the PRODUCTION database.");

/**
 * capacity seats, `preApproved` approved one by one first, then `racers`
 * approvals fired simultaneously on separate connections.
 */
async function race({ capacity, preApproved = 0, racers }) {
  const setup = new pg.Client({ connectionString: url });
  await setup.connect();
  const tag = `conc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let workshopId;
  let authUserId;
  try {
    const u = await setup.query("insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id", [`${tag}@example.invalid`]);
    authUserId = u.rows[0].id;
    const a = await setup.query(
      "insert into public.admin_profiles (auth_user_id, full_name, email) values ($1, 'Concurrency Test', $2) returning id",
      [authUserId, `${tag}@example.invalid`]
    );
    const adminId = a.rows[0].id;
    const w = await setup.query("insert into public.workshops (slug, name, capacity) values ($1, $1, $2) returning id", [tag, capacity]);
    workshopId = w.rows[0].id;

    const ids = [];
    for (let i = 0; i < preApproved + racers; i += 1) {
      const r = await setup.query("select public.submit_registration($1::jsonb) as r", [
        JSON.stringify({
          workshop_id: workshopId, full_name: `Concurrent ${i}`, father_name: "Father", id_document_type: "CNIC",
          encrypted_cnic: "v1:a:b:c", cnic_lookup_hash: hex64(`cnic:${tag}:${i}`),
          encrypted_pmdc_number: "v1:a:b:c", pmdc_lookup_hash: hex64(`pmdc:${tag}:${i}`),
          designation: "RESIDENT", training_year: "N/A", institution: "Test", mobile_number: "03001234567",
          email: `${tag}-${i}@example.invalid`, phaco_experience: "NONE", learning_expectations: "x", declaration_accepted: true,
        }),
      ]);
      ids.push(r.rows[0].r.registration_id);
    }
    const earlier = [];
    for (const id of ids.slice(0, preApproved)) {
      earlier.push((await setup.query("select public.approve_registration($1, $2, null) as r", [id, adminId])).rows[0].r.registration_number);
    }

    // One connection per approval, all fired together.
    const contenders = ids.slice(preApproved);
    const clients = await Promise.all(contenders.map(async () => {
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      return c;
    }));
    const results = await Promise.allSettled(
      contenders.map((id, i) => clients[i].query("select public.approve_registration($1, $2, null) as r", [id, adminId]))
    );
    await Promise.all(clients.map((c) => c.end()));

    const count = await setup.query("select count(*)::int c from public.registrations where workshop_id = $1 and status = 'APPROVED'", [workshopId]);
    const ok = results.filter((r) => r.status === "fulfilled");
    return {
      ok,
      full: results.filter((r) => r.status === "rejected" && /CAPACITY_FULL/.test(r.reason.message)),
      other: results.filter((r) => r.status === "rejected" && !/CAPACITY_FULL/.test(r.reason.message)),
      approvedInDb: count.rows[0].c,
      numbers: [...earlier, ...ok.map((r) => r.value.rows[0].r.registration_number)],
    };
  } finally {
    if (workshopId) {
      await setup.query("delete from public.registrations where workshop_id = $1", [workshopId]);
      await setup.query("delete from public.workshops where id = $1", [workshopId]);
    }
    if (authUserId) {
      await setup.query("delete from public.admin_activity_logs where admin_id in (select id from public.admin_profiles where auth_user_id = $1)", [authUserId]);
      await setup.query("delete from auth.users where id = $1", [authUserId]);
    }
    await setup.end();
  }
}

suite("concurrent approvals on real PostgreSQL", () => {
  it("never approves more than capacity when many admins approve at once (16 racing for 4 seats)", async () => {
    const r = await race({ capacity: 4, racers: 16 });
    expect(r.other).toEqual([]);
    expect(r.ok).toHaveLength(4);
    expect(r.full).toHaveLength(12);
    expect(r.approvedInDb).toBe(4);
    expect(new Set(r.numbers).size).toBe(4);
  });

  it("when only ONE seat remains, exactly one of 10 simultaneous approvals succeeds", async () => {
    const r = await race({ capacity: 4, preApproved: 3, racers: 10 });
    expect(r.other).toEqual([]);
    expect(r.ok).toHaveLength(1);
    expect(r.full).toHaveLength(9);
    expect(r.approvedInDb).toBe(4);
    expect(new Set(r.numbers).size).toBe(4); // registration numbers stay unique
  });
});

/**
 * Administrator provisioning (migration 20261215000500 + scripts/create-admin).
 * Every RPC here runs AS service_role, which (like on Supabase) has no direct
 * table privileges. Passwords used/returned are never printed.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { createTestDb, createAdmin } from "../helpers/db.mjs";
import { runCreateAdmin, parseArgs, describeRpcError } from "../../scripts/lib/create-admin-core.mjs";

let pg;
const FUNCS = ["admin_provision_profile(uuid,text,text,text,boolean)", "admin_set_profile_active(text,boolean)"];

/** Run fn as a database role, like PostgREST does for each request. */
async function asRole(role, fn) {
  await pg.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await pg.exec("reset role");
  }
}

/** supabase.rpc-like adapter executing as the given role. */
function rpcAs(role) {
  return async (name, args = {}) => {
    const keys = Object.keys(args);
    const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as result`;
    try {
      const res = await asRole(role, () => pg.query(sql, keys.map((k) => args[k])));
      return { data: res.rows[0].result, error: null };
    } catch (err) {
      return { data: null, error: { message: err.message, code: err.code } };
    }
  };
}
const serviceRpc = rpcAs("service_role");

async function newAuthUser(email) {
  return (await pg.query("insert into auth.users (email) values ($1) returning id", [email])).rows[0].id;
}
const profileByEmail = async (email) => (await pg.query("select * from public.admin_profiles where lower(email) = lower($1)", [email])).rows[0];
const count = async (table) => Number((await pg.query(`select count(*)::int as n from public.${table}`)).rows[0].n);

/** Fake Supabase Auth admin API backed by the test database's auth.users. */
function fakeAuth() {
  const auth = {
    findUserByEmail: vi.fn(async (email) => {
      const r = await pg.query("select id, email from auth.users where lower(email) = lower($1)", [email]);
      return r.rows[0] || null;
    }),
    createUser: vi.fn(async ({ email }) => ({ id: await newAuthUser(email) })),
    inviteUser: vi.fn(async (email) => ({ id: await newAuthUser(email) })),
    setPassword: vi.fn(async () => {}),
  };
  return auth;
}

function run(argv, { auth = fakeAuth(), rpc = serviceRpc, emailMode = "mock", passwords = ["Temp-Pass-ONE-xyz", "Temp-Pass-TWO-xyz"] } = {}) {
  const lines = [];
  const pw = [...passwords];
  const promise = runCreateAdmin(parseArgs(argv), { rpc, auth, emailMode, out: (l) => lines.push(l), newPassword: () => pw.shift() });
  return { promise, lines, auth };
}

beforeAll(async () => {
  pg = await createTestDb();
});

describe("privileges", () => {
  it("service_role still has NO direct table access to admin_profiles (unchanged)", async () => {
    await expect(asRole("service_role", () => pg.query("select id from public.admin_profiles limit 1"))).rejects.toThrow(/permission denied/);
    await expect(asRole("service_role", () => pg.query("insert into public.admin_profiles (auth_user_id, full_name, email) values (gen_random_uuid(), 'x', 'x@example.org')"))).rejects.toThrow(/permission denied/);
  });

  it("both functions are executable by service_role only (not PUBLIC, anon or authenticated)", async () => {
    for (const fn of FUNCS) {
      const r = await pg.query(
        `select has_function_privilege('service_role', $1, 'execute') as svc,
                has_function_privilege('anon', $1, 'execute') as anon,
                has_function_privilege('authenticated', $1, 'execute') as auth,
                (select count(*) from pg_proc p, aclexplode(p.proacl) a where p.oid = $1::regprocedure and a.grantee = 0)::int as public_grants,
                (select prosecdef from pg_proc where oid = $1::regprocedure) as security_definer`,
        [`public.${fn}`]
      );
      expect(r.rows[0], fn).toEqual({ svc: true, anon: false, auth: false, public_grants: 0, security_definer: true });
    }
  });

  it("anon and authenticated (even an active admin) are refused at execution", async () => {
    const { authUserId } = await createAdmin(pg, { email: "existing.admin@example.org" });
    const target = await newAuthUser("attacker.target@example.org");
    for (const role of ["anon", "authenticated"]) {
      const res = await rpcAs(role)("admin_provision_profile", { p_auth_user_id: target, p_full_name: "X", p_email: "attacker.target@example.org" });
      expect(res.error.message, role).toMatch(/permission denied/);
      const res2 = await rpcAs(role)("admin_set_profile_active", { p_email: "existing.admin@example.org", p_active: false });
      expect(res2.error.message, role).toMatch(/permission denied/);
    }
    await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [authUserId]);
    const asAdmin = await rpcAs("authenticated")("admin_set_profile_active", { p_email: "existing.admin@example.org", p_active: false });
    await pg.query("select set_config('request.jwt.claim.sub', '', false)");
    expect(asAdmin.error.message).toMatch(/permission denied/);
    expect(await profileByEmail("attacker.target@example.org")).toBeUndefined();
    expect((await profileByEmail("existing.admin@example.org")).active).toBe(true);
  });

  it("existing RLS policies and table grants are unchanged", async () => {
    const pol = await pg.query("select polname from pg_policy where polrelid = 'public.admin_profiles'::regclass");
    expect(pol.rows.map((r) => r.polname)).toEqual(["admin_profiles_self_or_admin"]);
    const svc = await pg.query("select count(*)::int as n from information_schema.role_table_grants where grantee = 'service_role' and table_schema = 'public'");
    expect(svc.rows[0].n).toBe(0);
  });
});

describe("admin_provision_profile (database function)", () => {
  it("creates a profile with normalised values and an activity log entry", async () => {
    const id = await newAuthUser("New.Admin@Example.org");
    const { data, error } = await serviceRpc("admin_provision_profile", { p_auth_user_id: id, p_full_name: "  Dr New Admin ", p_email: " NEW.admin@example.ORG ", p_role: "admin" });
    expect(error).toBeNull();
    expect(data).toMatchObject({ auth_user_id: id, email: "new.admin@example.org", role: "ADMIN", active: true, created: true });
    const p = await profileByEmail("new.admin@example.org");
    expect(p.full_name).toBe("Dr New Admin");
    const log = await pg.query("select admin_id, action, entity_type, details from public.admin_activity_logs where entity_id = $1", [p.id]);
    expect(log.rows).toEqual([{ admin_id: null, action: "ADMIN_PROVISIONED", entity_type: "admin_profile", details: { role: "ADMIN", reactivated: false, via: "create-admin script" } }]);
  });

  it("re-running updates the same profile and reactivates it", async () => {
    const id = await newAuthUser("rerun@example.org");
    await serviceRpc("admin_provision_profile", { p_auth_user_id: id, p_full_name: "First", p_email: "rerun@example.org" });
    await serviceRpc("admin_set_profile_active", { p_email: "rerun@example.org", p_active: false });
    const { data } = await serviceRpc("admin_provision_profile", { p_auth_user_id: id, p_full_name: "Second", p_email: "rerun@example.org" });
    expect(data.created).toBe(false);
    const p = await profileByEmail("rerun@example.org");
    expect([p.full_name, p.active]).toEqual(["Second", true]);
    expect(Number((await pg.query("select count(*) from public.admin_profiles where auth_user_id = $1", [id])).rows[0].count)).toBe(1);
  });

  it("rejects invalid input", async () => {
    const id = await newAuthUser("valid.user@example.org");
    const other = await newAuthUser("other.user@example.org");
    await serviceRpc("admin_provision_profile", { p_auth_user_id: other, p_full_name: "Other", p_email: "other.user@example.org" });
    const base = { p_auth_user_id: id, p_full_name: "Valid Name", p_email: "valid.user@example.org", p_role: "ADMIN" };
    const cases = [
      [{ p_full_name: "" }, "INVALID_FULL_NAME"],
      [{ p_full_name: "   " }, "INVALID_FULL_NAME"],
      [{ p_full_name: null }, "INVALID_FULL_NAME"],
      [{ p_full_name: "x".repeat(201) }, "INVALID_FULL_NAME"],
      [{ p_full_name: "Bad\nName" }, "INVALID_FULL_NAME"],
      [{ p_email: "not-an-email" }, "INVALID_EMAIL"],
      [{ p_email: "a b@example.org" }, "INVALID_EMAIL"],
      [{ p_email: null }, "INVALID_EMAIL"],
      [{ p_role: "SUPERADMIN" }, "INVALID_ROLE"],
      [{ p_role: "service_role" }, "INVALID_ROLE"],
      [{ p_role: "" }, "INVALID_ROLE"],
      [{ p_auth_user_id: null }, "INVALID_AUTH_USER"],
      [{ p_auth_user_id: "00000000-0000-0000-0000-000000000001" }, "AUTH_USER_NOT_FOUND"],
      [{ p_email: "someone.else@example.org" }, "EMAIL_MISMATCH"],
    ];
    const before = await count("admin_profiles");
    for (const [override, expected] of cases) {
      const { error } = await serviceRpc("admin_provision_profile", { ...base, ...override });
      expect(error?.message, JSON.stringify(override)).toBe(expected);
    }
    // Email of a profile owned by a different Auth user.
    await pg.query("update auth.users set email = 'other.user@example.org' where id = $1", [id]);
    const clash = await serviceRpc("admin_provision_profile", { ...base, p_email: "other.user@example.org" });
    expect(clash.error.message).toBe("EMAIL_IN_USE");
    await pg.query("update auth.users set email = 'valid.user@example.org' where id = $1", [id]);
    expect(await count("admin_profiles")).toBe(before);
  });

  it("dry run validates but writes nothing", async () => {
    const [profiles, logs] = [await count("admin_profiles"), await count("admin_activity_logs")];
    const id = await newAuthUser("dry.run@example.org");
    expect((await serviceRpc("admin_provision_profile", { p_auth_user_id: null, p_full_name: "Dry", p_email: "dry.run@example.org", p_dry_run: true })).data).toEqual({ ready: true, existing_profile: false, role: "ADMIN" });
    expect((await serviceRpc("admin_provision_profile", { p_auth_user_id: id, p_full_name: "Dry", p_email: "dry.run@example.org", p_dry_run: true })).data.ready).toBe(true);
    expect((await serviceRpc("admin_provision_profile", { p_auth_user_id: null, p_full_name: "", p_email: "dry.run@example.org", p_dry_run: true })).error.message).toBe("INVALID_FULL_NAME");
    expect([await count("admin_profiles"), await count("admin_activity_logs")]).toEqual([profiles, logs]);
  });
});

describe("admin_set_profile_active (database function)", () => {
  it("deactivates by email, logs only real changes, and validates input", async () => {
    const id = await newAuthUser("deact@example.org");
    await serviceRpc("admin_provision_profile", { p_auth_user_id: id, p_full_name: "Deact", p_email: "deact@example.org" });
    const p = await profileByEmail("deact@example.org");
    expect((await serviceRpc("admin_set_profile_active", { p_email: "DEACT@example.org", p_active: false })).data).toMatchObject({ found: true, active: false, changed: true });
    expect((await serviceRpc("admin_set_profile_active", { p_email: "deact@example.org", p_active: false })).data.changed).toBe(false);
    const logs = await pg.query("select action from public.admin_activity_logs where entity_id = $1 order by created_at", [p.id]);
    expect(logs.rows.map((r) => r.action)).toEqual(["ADMIN_PROVISIONED", "ADMIN_DEACTIVATED"]);
    expect((await serviceRpc("admin_set_profile_active", { p_email: "nobody@example.org", p_active: false })).data).toEqual({ found: false });
    expect((await serviceRpc("admin_set_profile_active", { p_email: "bad", p_active: false })).error.message).toBe("INVALID_EMAIL");
    expect((await serviceRpc("admin_set_profile_active", { p_email: "deact@example.org", p_active: null })).error.message).toBe("INVALID_ACTIVE_FLAG");
  });
});

describe("create-admin script logic", () => {
  it("creates a new admin: Auth user + profile, temporary password returned once (never in output lines)", async () => {
    const r = run(["--email", "fresh.admin@example.org", "--name", "Fresh Admin"]);
    const result = await r.promise;
    expect(result.action).toBe("created");
    expect(result.temporaryPassword).toBe("Temp-Pass-ONE-xyz");
    expect(r.auth.createUser).toHaveBeenCalledTimes(1);
    expect((await profileByEmail("fresh.admin@example.org")).active).toBe(true);
    expect(r.lines.join("\n")).not.toContain("Temp-Pass");
  });

  it("database NOT ready (migration missing): fails before any Auth user is created", async () => {
    const missing = async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.admin_provision_profile(...) in the schema cache" } });
    const r = run(["--email", "early@example.org", "--name", "Early"], { rpc: missing });
    await expect(r.promise).rejects.toThrow(/apply the migration supabase\/migrations\/20261215000500_admin_provisioning\.sql/);
    expect(r.auth.findUserByEmail).not.toHaveBeenCalled();
    expect(r.auth.createUser).not.toHaveBeenCalled();
  });

  it("wrong key (permission denied, e.g. anon key): fails before any Auth user is created", async () => {
    const r = run(["--email", "early2@example.org", "--name", "Early"], { rpc: rpcAs("anon") });
    await expect(r.promise).rejects.toThrow(/Permission denied .* service_role/);
    expect(r.auth.createUser).not.toHaveBeenCalled();
    expect((await pg.query("select 1 from auth.users where email = 'early2@example.org'")).rows).toHaveLength(0);
  });

  it("input the database rejects: fails before any Auth user is created", async () => {
    const r = run(["--email", "early3@example.org", "--name", "Bad\u0007Name"]);
    await expect(r.promise).rejects.toThrow(/name is invalid/);
    expect(r.auth.createUser).not.toHaveBeenCalled();
  });

  it("partially created user (Auth user, no profile) WITHOUT --reset-password: links the profile, password untouched, none returned", async () => {
    await newAuthUser("partial.one@example.org");
    const r = run(["--email", "partial.one@example.org", "--name", "Partial One"]);
    const result = await r.promise;
    expect(result.action).toBe("linked");
    expect(result.temporaryPassword).toBeUndefined();
    expect(r.auth.setPassword).not.toHaveBeenCalled();
    expect(r.auth.createUser).not.toHaveBeenCalled();
    expect(r.lines.join("\n")).toMatch(/add --reset-password/);
    expect(await profileByEmail("partial.one@example.org")).toBeDefined();
  });

  it("partially created user WITH --reset-password: sets a new password for THAT user, links the profile, returns the password", async () => {
    const id = await newAuthUser("partial.two@example.org");
    const r = run(["--email", "partial.two@example.org", "--name", "Partial Two", "--reset-password"]);
    const result = await r.promise;
    expect(result).toMatchObject({ action: "password_reset", temporaryPassword: "Temp-Pass-ONE-xyz" });
    expect(r.auth.setPassword).toHaveBeenCalledTimes(1);
    expect(r.auth.setPassword).toHaveBeenCalledWith(id, "Temp-Pass-ONE-xyz");
    expect(r.auth.createUser).not.toHaveBeenCalled();
    expect((await profileByEmail("partial.two@example.org")).auth_user_id).toBe(id);
    expect(r.lines.join("\n")).not.toContain("Temp-Pass");
  });

  it("--reset-password does NOT change the password when the profile cannot be saved", async () => {
    const owner = await newAuthUser("clash.owner@example.org");
    await serviceRpc("admin_provision_profile", { p_auth_user_id: owner, p_full_name: "Owner", p_email: "clash.owner@example.org" });
    // A second Auth user whose email is already on the owner's profile (profile email edited by hand).
    await pg.query("update public.admin_profiles set email = 'clash.victim@example.org' where auth_user_id = $1", [owner]);
    await newAuthUser("clash.victim@example.org");
    const r = run(["--email", "clash.victim@example.org", "--name", "Victim", "--reset-password"]);
    await expect(r.promise).rejects.toThrow(/already linked to a different administrator/);
    expect(r.auth.setPassword).not.toHaveBeenCalled();
  });

  it("--reset-password for a user that does not exist yet simply creates it", async () => {
    const r = run(["--email", "brand.new@example.org", "--name", "Brand New", "--reset-password"]);
    const result = await r.promise;
    expect(result.action).toBe("created");
    expect(r.auth.setPassword).not.toHaveBeenCalled();
  });

  it("rejects contradictory or invalid options locally, with no database or Auth call", async () => {
    const rpc = vi.fn();
    for (const [argv, msg] of [
      [["--email", "x@example.org", "--name", "X", "--invite", "--reset-password"], /either --invite or --reset-password/],
      [["--email", "x@example.org", "--deactivate", "--reset-password"], /cannot be combined/],
      [["--email", "nope", "--name", "X"], /valid address/],
      [["--email", "x@example.org"], /--name/],
      [["--email", "x@example.org", "--name", "X", "--role", "OWNER"], /role is not allowed/],
    ]) {
      const r = run(argv, { rpc });
      await expect(r.promise, argv.join(" ")).rejects.toThrow(msg);
      expect(r.auth.findUserByEmail).not.toHaveBeenCalled();
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("--invite is refused in mock mode (exit code 2) before any call", async () => {
    const rpc = vi.fn();
    const r = run(["--email", "inv@example.org", "--name", "Inv", "--invite"], { rpc, emailMode: "mock" });
    await expect(r.promise).rejects.toMatchObject({ exitCode: 2 });
    expect(rpc).not.toHaveBeenCalled();
    expect(r.auth.inviteUser).not.toHaveBeenCalled();
  });

  it("--deactivate goes through admin_set_profile_active", async () => {
    const r = run(["--email", "fresh.admin@example.org", "--deactivate"]);
    expect((await r.promise).action).toBe("deactivated");
    expect((await profileByEmail("fresh.admin@example.org")).active).toBe(false);
  });

  it("error messages never echo raw database details", () => {
    expect(describeRpcError({ code: "XX000", message: "internal detail with secrets" }).message).toBe("Database error (XX000).");
    // supabase-js reports network failures as an error result, not a throw.
    expect(describeRpcError({ code: "", message: "TypeError: fetch failed" }).message).toMatch(/Could not reach Supabase/);
  });
});

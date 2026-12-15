/**
 * In-process PostgreSQL (PGlite) loaded with the REAL migrations from
 * supabase/migrations, plus minimal stubs for what Supabase provides
 * (auth schema, auth.uid(), and the anon/authenticated/service_role roles).
 */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const MIGRATIONS_DIR = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));

const SUPABASE_STUBS = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text);
  create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  -- Like a real Supabase project: objects created by postgres in "public" are
  -- granted to the API roles by default. The migrations must revoke these.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

export async function createTestDb() {
  const pg = new PGlite();
  await pg.exec(SUPABASE_STUBS);
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    try {
      await pg.exec(sql);
    } catch (err) {
      err.message = `Migration ${file} failed: ${err.message}`;
      throw err;
    }
  }
  return pg;
}

/**
 * Adapter with the same shape the server uses for Supabase:
 *   rpc(name, args) -> { data, error }
 * Named arguments are passed exactly like PostgREST does.
 */
export function pgRpcAdapter(pg) {
  return {
    async rpc(name, args = {}) {
      if (!/^[a-z_]+$/.test(name)) throw new Error("bad rpc name");
      const keys = Object.keys(args);
      const params = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
      const values = keys.map((k) => {
        const v = args[k];
        return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
      });
      try {
        const res = await pg.query(`select public.${name}(${params}) as result`, values);
        return { data: res.rows[0]?.result ?? null, error: null };
      } catch (err) {
        return { data: null, error: { message: err.message, code: err.code } };
      }
    },
  };
}

/** Create an auth user + active admin profile. Returns { authUserId, adminId }. */
export async function createAdmin(pg, { email = "admin@example.org", name = "Test Admin", active = true } = {}) {
  const user = await pg.query("insert into auth.users (email) values ($1) returning id", [email]);
  const authUserId = user.rows[0].id;
  const admin = await pg.query(
    "insert into public.admin_profiles (auth_user_id, full_name, email, active) values ($1, $2, $3, $4) returning id",
    [authUserId, name, email, active]
  );
  return { authUserId, adminId: admin.rows[0].id };
}

export async function workshopBySlug(pg, slug) {
  const res = await pg.query("select * from public.workshops where slug = $1", [slug]);
  return res.rows[0];
}

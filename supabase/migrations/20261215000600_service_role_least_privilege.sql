-- =============================================================================
-- Ophthalmic Wet Lab: least privilege for service_role on application tables
--
-- Supabase grants ALL on new tables in "public" to anon, authenticated and
-- service_role by default. Migration 0003 already revokes the client roles
-- (anon, authenticated). This migration does the same for service_role, so
-- the server key can use the application ONLY through the SECURITY DEFINER
-- functions (which validate input, enforce capacity and write audit logs),
-- exactly as designed and tested. It cannot read the encrypted CNIC / PMDC
-- columns or lookup hashes directly, nor bypass the business rules.
--
-- Found when verifying the production project: its service_role had full
-- table privileges, unlike the testing project. Idempotent; no data changes.
-- Supabase-managed schemas (auth, storage, ...) are not touched.
-- =============================================================================

revoke all on all tables    in schema public from service_role;
revoke all on all sequences in schema public from service_role;

-- Future tables/sequences created by postgres in "public" are not granted to
-- the API roles automatically either; each migration grants what it needs.
alter default privileges in schema public revoke all on tables    from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;

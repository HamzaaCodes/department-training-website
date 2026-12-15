// Public: Supabase URL + anon key for the admin login page.
import { getAdminConfig } from "../../server/handlers/public.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(getAdminConfig);

export const config = { path: "/api/admin-config" };

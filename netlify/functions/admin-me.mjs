// Admin: verify session and return the admin profile.
import { adminMe } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminMe);

export const config = { path: "/api/admin-me" };

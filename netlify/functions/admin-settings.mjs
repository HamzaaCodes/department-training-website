// Admin: settings and email templates.
import { adminSettings } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminSettings);

export const config = { path: "/api/admin-settings" };

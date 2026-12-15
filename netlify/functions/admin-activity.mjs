// Admin: recent administrator activity.
import { adminActivity } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminActivity);

export const config = { path: "/api/admin-activity" };

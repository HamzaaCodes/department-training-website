// Admin: dashboard statistics.
import { adminDashboard } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminDashboard);

export const config = { path: "/api/admin-dashboard" };

// Admin: workshops with seat statistics.
import { adminListWorkshops } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminListWorkshops);

export const config = { path: "/api/admin-workshops" };

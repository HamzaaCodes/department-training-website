// Admin: search / filter / paginate registrations.
import { adminListRegistrations } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminListRegistrations);

export const config = { path: "/api/admin-list-registrations" };

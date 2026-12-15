// Admin: CSV / JSON export (no CNIC/PMDC).
import { adminExportRegistrations } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminExportRegistrations);

export const config = { path: "/api/admin-export-registrations" };

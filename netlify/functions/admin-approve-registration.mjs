// Admin: atomic approval with capacity check.
import { adminApproveRegistration } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminApproveRegistration);

export const config = { path: "/api/admin-approve-registration" };

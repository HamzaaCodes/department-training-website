// Admin: cancel (releases the seat if approved).
import { adminCancelRegistration } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminCancelRegistration);

export const config = { path: "/api/admin-cancel-registration" };

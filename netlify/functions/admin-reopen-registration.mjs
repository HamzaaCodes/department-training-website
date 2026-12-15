// Admin: reopen a rejected/cancelled/waitlisted application as pending.
import { adminReopenRegistration } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminReopenRegistration);

export const config = { path: "/api/admin-reopen-registration" };

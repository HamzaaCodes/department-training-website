// Admin: mark an approved participant as completed/attended.
import { adminCompleteRegistration } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminCompleteRegistration);

export const config = { path: "/api/admin-complete-registration" };

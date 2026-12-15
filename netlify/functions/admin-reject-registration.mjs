// Admin: reject an application.
import { adminRejectRegistration } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminRejectRegistration);

export const config = { path: "/api/admin-reject-registration" };

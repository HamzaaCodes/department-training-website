// Admin: edit participant details / internal remarks.
import { adminUpdateRegistration } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminUpdateRegistration);

export const config = { path: "/api/admin-update-registration" };

// Admin: registration details (sensitive fields only on logged reveal).
import { getRegistrationDetails } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(getRegistrationDetails);

export const config = { path: "/api/get-registration-details" };

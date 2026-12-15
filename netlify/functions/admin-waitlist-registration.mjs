// Admin: place an application on the waitlist.
import { adminWaitlistRegistration } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminWaitlistRegistration);

export const config = { path: "/api/admin-waitlist-registration" };

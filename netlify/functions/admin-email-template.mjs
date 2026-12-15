// Admin: render a default email template for a registration.
import { adminEmailTemplate } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminEmailTemplate);

export const config = { path: "/api/admin-email-template" };

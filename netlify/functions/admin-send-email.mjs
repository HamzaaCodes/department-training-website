// Admin: send / retry / compose / discard emails.
import { adminSendEmail } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminSendEmail);

export const config = { path: "/api/admin-send-email" };

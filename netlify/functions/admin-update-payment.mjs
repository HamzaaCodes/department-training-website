// Admin: mark fee paid/unpaid, amount, reference, remarks.
import { adminUpdatePayment } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminUpdatePayment);

export const config = { path: "/api/admin-update-payment" };

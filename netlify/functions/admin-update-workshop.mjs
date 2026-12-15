// Admin: create / edit workshops, capacity, open/close.
import { adminUpdateWorkshop } from "../../server/handlers/admin.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(adminUpdateWorkshop);

export const config = { path: "/api/admin-update-workshop" };

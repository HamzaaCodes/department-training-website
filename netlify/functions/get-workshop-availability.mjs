// Public: aggregate workshop availability (no participant data).
import { getWorkshopAvailability } from "../../server/handlers/public.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(getWorkshopAvailability);

export const config = { path: "/api/get-workshop-availability" };

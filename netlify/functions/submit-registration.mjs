// Public: submit a registration application (status PENDING).
import { submitRegistration } from "../../server/handlers/public.mjs";
import { netlifyHandler } from "../../server/lib/deps.mjs";

export default netlifyHandler(submitRegistration);

export const config = { path: "/api/submit-registration" };

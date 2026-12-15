// Scheduled: retry failed / queued system emails every 15 minutes.
import { processEmailQueue } from "../../server/handlers/scheduled.mjs";
import { productionDeps } from "../../server/lib/deps.mjs";

export default async () => {
  await processEmailQueue(productionDeps());
  return new Response("ok");
};

export const config = { schedule: "*/15 * * * *" };

// Scheduled: apply the data-retention policy once a day.
import { purgeExpiredData } from "../../server/handlers/scheduled.mjs";
import { productionDeps } from "../../server/lib/deps.mjs";

export default async () => {
  await purgeExpiredData(productionDeps());
  return new Response("ok");
};

export const config = { schedule: "@daily" };

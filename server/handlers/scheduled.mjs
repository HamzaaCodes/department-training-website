/**
 * Scheduled jobs (Netlify Scheduled Functions).
 */
import { rpc } from "../lib/http.mjs";
import { deliverEmail } from "../lib/email.mjs";

export const MAX_SYSTEM_EMAIL_ATTEMPTS = 5;

/** Retry failed/queued SYSTEM emails (acknowledgements, admin notifications). */
export async function processEmailQueue(deps) {
  const rows = await rpc(deps, "list_retryable_emails", { p_max_attempts: MAX_SYSTEM_EMAIL_ATTEMPTS, p_limit: 25 });
  const summary = { attempted: 0, sent: 0, failed: 0, skipped: 0 };
  for (const row of rows || []) {
    summary.attempted += 1;
    try {
      const result = await deliverEmail(deps, row.id);
      if (result.delivery_status === "sent") summary.sent += 1;
      else summary.failed += 1;
    } catch {
      summary.skipped += 1; // claimed elsewhere or state changed
    }
  }
  deps.log?.info?.("Email queue processed", summary);
  return summary;
}

/** Apply the retention policy (see Admin → Settings → Retention). */
export async function purgeExpiredData(deps) {
  const result = await rpc(deps, "purge_expired_data", {});
  deps.log?.info?.("Retention purge completed", result);
  return result;
}

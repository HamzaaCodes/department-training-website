/**
 * The scheduled jobs that remain after the registration portal and admin panel
 * were removed: they keep applying the data-retention policy to records that
 * already exist in the database, and flush any queued system emails.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { createTestContext } from "../helpers/deps.mjs";
import { purgeExpiredData, processEmailQueue } from "../../server/handlers/scheduled.mjs";

let t;
beforeAll(async () => {
  t = await createTestContext();
});

describe("scheduled jobs", () => {
  it("purge-expired-data runs the retention policy and reports counts", async () => {
    const result = await purgeExpiredData(t.deps);
    expect(result).toMatchObject({
      registrations_deleted: expect.any(Number),
      activity_logs_deleted: expect.any(Number),
      rate_limit_rows_deleted: expect.any(Number),
    });
  });

  it("purge-expired-data deletes rate-limit rows older than 24 hours and keeps recent ones", async () => {
    await t.pg.query(
      "insert into public.rate_limits (bucket, window_start, hits) values ('old', now() - interval '2 days', 1), ('recent', now(), 1)"
    );
    const result = await purgeExpiredData(t.deps);
    expect(result.rate_limit_rows_deleted).toBe(1);
    const left = await t.pg.query("select bucket from public.rate_limits order by bucket");
    expect(left.rows.map((r) => r.bucket)).toEqual(["recent"]);
  });

  it("process-email-queue is a no-op when nothing is queued", async () => {
    const summary = await processEmailQueue(t.deps);
    expect(summary).toEqual({ attempted: 0, sent: 0, failed: 0, skipped: 0 });
    expect(t.mailer.attempts).toBe(0);
  });
});

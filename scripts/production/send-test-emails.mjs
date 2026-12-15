#!/usr/bin/env node
/**
 * Controlled Resend delivery test: sends each email template ONCE to ONE inbox
 * you control. Never touches a real database or real participants.
 *
 *   node --env-file=<path-to-resend-test.env> scripts/production/send-test-emails.mjs \
 *     --to you@your-inbox.example --confirm-to you@your-inbox.example \
 *     --site-url https://<site-name>.netlify.app [--check-only] [--types ACKNOWLEDGEMENT,CONFIRMATION]
 *
 * The env file (keep it OUTSIDE the repository, e.g. in
 * %USERPROFILE%\.ophthalmic-wetlab-production\) must contain:
 *   RESEND_API_KEY=re_...                    (from your existing Resend account)
 *   EMAIL_FROM=registrations@<verified-domain>  (or onboarding@resend.dev, which
 *                                             Resend delivers only to the
 *                                             account owner's own address)
 *   EMAIL_REPLY_TO=<monitored address>       (optional)
 *
 * What it does:
 *   1. Checks the sender domain's verification status in Resend and prints the
 *      DNS records still required (record values are public DNS data).
 *   2. Renders the REAL templates with the REAL SQL renderer (an in-memory
 *      database running the repository migrations) for one synthetic,
 *      clearly-labelled participant.
 *   3. Sends each email through the production Resend client, subject
 *      prefixed with "[TEST]", to the single confirmed address.
 * With --check-only it stops after step 1.
 */
import { randomUUID } from "node:crypto";
import { readEnv } from "../../server/lib/env.mjs";
import { createMailer } from "../../server/lib/mailer.mjs";
import { renderEmailHtml, composeText } from "../../server/lib/email.mjs";
import { addressOf } from "../../server/lib/readiness.mjs";
import { registrationDetailUrl } from "../../server/lib/admin-urls.mjs";

const args = process.argv.slice(2);
const flag = (n) => {
  const i = args.indexOf(`--${n}`);
  return i === -1 ? undefined : args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true;
};
const fail = (m) => {
  console.error(`✗ ${m}`);
  process.exit(1);
};

const env = readEnv({ ...process.env, EMAIL_MODE: "resend" });
let mailer;
try {
  mailer = createMailer(env); // validates RESEND_API_KEY / EMAIL_FROM (placeholders refused)
} catch (err) {
  fail(err.message);
}

// ---- 1. Sender domain status --------------------------------------------------------
const senderDomain = addressOf(env.emailFrom).split("@")[1]?.toLowerCase();
const res = await fetch("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${env.resendApiKey}` } });
if (res.status === 401 || res.status === 403) fail("Resend rejected the API key (check it is a valid key with sending + domain read access).");
const list = res.ok ? (await res.json()).data || [] : [];
if (senderDomain === "resend.dev") {
  console.log("Sender: onboarding@resend.dev (Resend's test sender). Delivers ONLY to your Resend account's own email address.");
} else {
  const domain = list.find((d) => d.name?.toLowerCase() === senderDomain);
  if (!domain) {
    console.log(`✗ Domain "${senderDomain}" is not added to this Resend account. Add it in Resend → Domains, then add the DNS records it shows.`);
    console.log(`  Domains in this account: ${list.map((d) => `${d.name} (${d.status})`).join(", ") || "none"}`);
    process.exit(1);
  }
  const detail = await (await fetch(`https://api.resend.com/domains/${domain.id}`, { headers: { Authorization: `Bearer ${env.resendApiKey}` } })).json();
  console.log(`Sender domain ${domain.name}: ${detail.status}`);
  for (const r of detail.records || []) {
    console.log(`  ${r.status === "verified" ? "✓" : "…"} ${r.record} ${r.type} ${r.name} → ${r.value}${r.priority ? ` (priority ${r.priority})` : ""}  [${r.status}]`);
  }
  if (detail.status !== "verified") {
    console.log("Add the pending records at your DNS provider, then click Verify in Resend. Not sending until the domain is verified.");
    process.exit(1);
  }
}
if (args.includes("--check-only")) process.exit(0);

// ---- 2. Controlled recipient ---------------------------------------------------------
const to = String(flag("to") || "").trim().toLowerCase();
const confirm = String(flag("confirm-to") || "").trim().toLowerCase();
if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(to)) fail("--to must be exactly ONE email address (an inbox you control).");
if (to !== confirm) fail("--confirm-to must repeat the --to address exactly (guards against typos).");
const siteUrl = String(flag("site-url") || "").replace(/\/+$/, "");
if (!/^https:\/\//.test(siteUrl)) fail("--site-url must be the production https:// address (used for links in the emails).");

// ---- 3. Render the real templates with the real SQL, for a synthetic participant -----
const { createTestDb, pgRpcAdapter } = await import("../../tests/helpers/db.mjs");
const pg = await createTestDb();
const db = pgRpcAdapter(pg);
const ws = (await pg.query("select id, name from workshops where slug = 'squint-station'")).rows[0];
const reg = (
  await db.rpc("submit_registration", {
    p_data: {
      workshop_id: ws.id, full_name: "TEST Participant (delivery test)", father_name: "Test", id_document_type: "CNIC",
      encrypted_cnic: "v1:a:b:c", cnic_lookup_hash: "0".repeat(64), encrypted_pmdc_number: "v1:a:b:c", pmdc_lookup_hash: "1".repeat(64),
      designation: "RESIDENT", training_year: "Year 2", institution: "Delivery test only", mobile_number: "03000000000",
      email: to, phaco_experience: "NONE", learning_expectations: "Delivery test", declaration_accepted: true, ip_bucket: "test",
    },
  })
).data;
await pg.query("update registrations set registration_number = 'OWL-TEST-00001' where id = $1", [reg.registration_id]);

const wanted = flag("types") && flag("types") !== true ? String(flag("types")).split(",") : ["ACKNOWLEDGEMENT", "ADMIN_NOTIFICATION", "CONFIRMATION", "WAITLIST_PROMOTION", "REJECTION", "WAITLIST", "CANCELLATION", "DUPLICATE_NOTICE"];
const runId = randomUUID().slice(0, 8);
console.log(`\nSending ${wanted.length} test email(s) to ${to} (run ${runId}):`);
for (const type of wanted) {
  const { data, error } = await db.rpc("render_email_template", {
    p_email_type: type,
    p_registration_id: reg.registration_id,
    p_extra: { dashboard_link: registrationDetailUrl(siteUrl, reg.registration_id) },
  });
  if (error) fail(`Rendering ${type} failed: ${error.message}`);
  const text = composeText(`THIS IS A DELIVERY TEST. No real application exists.\n\n${data.body_text}`, null);
  try {
    const sent = await mailer.send({ to: [to], subject: `[TEST] ${data.subject}`, html: renderEmailHtml(text), text, idempotencyKey: `delivery-test-${runId}-${type}` });
    console.log(`  ✓ ${type.padEnd(19)} Resend id ${sent.id}`);
  } catch (err) {
    console.log(`  ✗ ${type.padEnd(19)} ${err.message}`);
  }
}
console.log("\nCheck the inbox (and spam folder): sender name, subject, links, reply-to.");

#!/usr/bin/env node
/**
 * Set the PRODUCTION environment variables on the Netlify site.
 *
 *   node scripts/production/configure-netlify-env.mjs --site <site-name> \
 *     --site-url https://<site-name>.netlify.app \
 *     [--email-from "registrations@<verified-domain>" --reply-to "<monitored-address>"] \
 *     [--admin-email "<confirmed departmental address>"] [--apply | --verify]
 *
 * Without --apply it is a DRY RUN: it validates everything and prints the plan
 * (names, contexts, scopes, where each value comes from), never the values.
 * --verify reads the site's variables back and compares them with the plan
 * (secret values are compared by presence/metadata only; Netlify does not
 * return them), then prints the production readiness checklist.
 *
 * --free-plan: Netlify's Free plan refuses secret variables and per-context /
 * per-scope variables (HTTP 403/422). In this mode every variable is stored as
 * an ordinary variable for ALL contexts and scopes. Then turn OFF deploy
 * previews and branch deploys (Site configuration → Build & deploy →
 * Branches and deploy contexts) so only production builds ever see the keys.
 *
 * Email settings are optional: without --email-from, EMAIL_MODE / EMAIL_FROM /
 * EMAIL_REPLY_TO are left unset (email delivery stays disabled, fail closed).
 *
 * Sources (no secret ever passes through the terminal output or chat):
 *   • Supabase URL + API keys: fetched from the production project with the
 *     Supabase CLI (must be logged in: `npx supabase login`).
 *   • CNIC / PMDC / lookup keys + project ref: the local production secrets
 *     file (outside the repository), default
 *     %USERPROFILE%\.ophthalmic-wetlab-production\production-secrets.env
 *   • RESEND_API_KEY: NOT set here. Enter it yourself in the Netlify dashboard
 *     (Site configuration → Environment variables), marked as secret.
 *
 * Requires the Netlify CLI to be logged in: `npx netlify-cli login`.
 * Values are stored for the "production" context only and, for secrets, with
 * --secret (Netlify will not show them again).
 */
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readEnv, keyConfigErrors } from "../../server/lib/env.mjs";
import { productionConfigErrors, resendConfigErrors, supabaseProjectRef, TESTING_SUPABASE_PROJECT_REF } from "../../server/lib/readiness.mjs";

const args = process.argv.slice(2);
const flag = (n) => {
  const i = args.indexOf(`--${n}`);
  return i === -1 ? undefined : args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true;
};
const APPLY = args.includes("--apply");
const VERIFY = args.includes("--verify");
const FREE_PLAN = args.includes("--free-plan");
const SECRETS_FILE = flag("secrets-file") || path.join(os.homedir(), ".ophthalmic-wetlab-production", "production-secrets.env");
const site = flag("site");
const siteUrl = String(flag("site-url") || "").replace(/\/+$/, "");
const emailFrom = flag("email-from");
const replyTo = flag("reply-to");
const adminEmail = flag("admin-email");

const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};
if (!site || site === true) fail("--site <netlify-site-name> is required.");
if (!siteUrl) fail("--site-url https://... is required.");
const withEmail = Boolean(emailFrom && emailFrom !== true);
if (withEmail && (!replyTo || replyTo === true)) fail('--reply-to "<monitored departmental address>" is required together with --email-from.');
if (!withEmail && replyTo && replyTo !== true) fail("--reply-to needs --email-from as well.");
if (!existsSync(SECRETS_FILE)) fail(`Production secrets file not found: ${SECRETS_FILE}`);

const secretsText = readFileSync(SECRETS_FILE, "utf8");
const secret = (n) => (secretsText.match(new RegExp(`^${n}=(.+)$`, "m")) || [])[1]?.trim();
const ref = secret("SUPABASE_PROJECT_REF");
if (!ref || ref === TESTING_SUPABASE_PROJECT_REF) fail("SUPABASE_PROJECT_REF in the secrets file is missing or is the TESTING project.");

// ---- Supabase API keys (in memory only) ------------------------------------------
const keysRun = spawnSync("npx", ["--no-install", "supabase", "projects", "api-keys", `--remote=${ref}`, "--reveal", "--output=json"], { encoding: "utf8", shell: true });
let apiKeys;
try {
  apiKeys = JSON.parse(keysRun.stdout.slice(keysRun.stdout.indexOf("[")));
} catch {
  fail("Could not read the Supabase API keys. Is the Supabase CLI logged in (`npx supabase login`)?");
}
const anon = apiKeys.find((k) => k.name === "anon")?.api_key;
const service = apiKeys.find((k) => k.name === "service_role")?.api_key;
if (!anon || !service) fail("Supabase anon / service_role keys not found for the production project.");

// ---- The production configuration ------------------------------------------------
const vars = [
  // name, value, secret?, source
  ["SUPABASE_URL", `https://${ref}.supabase.co`, false, `production project ${ref}`],
  ["SUPABASE_ANON_KEY", anon, false, "Supabase CLI (public anon key)"],
  ["SUPABASE_SERVICE_ROLE_KEY", service, true, "Supabase CLI"],
  ["CNIC_ENCRYPTION_KEY", secret("CNIC_ENCRYPTION_KEY"), true, "secrets file"],
  ["PMDC_ENCRYPTION_KEY", secret("PMDC_ENCRYPTION_KEY"), true, "secrets file"],
  ["CNIC_LOOKUP_HMAC_KEY", secret("CNIC_LOOKUP_HMAC_KEY"), true, "secrets file"],
  ["APP_BASE_URL", siteUrl, false, "--site-url"],
];
if (withEmail) {
  vars.push(["EMAIL_MODE", "resend", false, "fixed"], ["EMAIL_FROM", emailFrom, false, "--email-from"], ["EMAIL_REPLY_TO", replyTo, false, "--reply-to"]);
}
if (adminEmail && adminEmail !== true) vars.push(["ADMIN_NOTIFICATION_EMAIL", adminEmail, false, "--admin-email"]);

// ---- Validate exactly as the production server will ------------------------------
const source = Object.fromEntries(vars.map(([k, v]) => [k, v]));
const env = readEnv({ ...source, CONTEXT: "production", RESEND_API_KEY: "re_validationplaceholder" });
const errors = [
  ...productionConfigErrors(env),
  ...keyConfigErrors(env, { production: true }),
  ...(withEmail ? resendConfigErrors(env).filter((e) => !e.startsWith("RESEND_API_KEY")) : []),
];
if (supabaseProjectRef(env.supabaseUrl) !== ref) errors.push("SUPABASE_URL does not match the production project.");
// Never reuse local/testing keys in production.
const localEnvFile = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../../.env");
if (existsSync(localEnvFile)) {
  const local = readFileSync(localEnvFile, "utf8");
  for (const k of ["CNIC_ENCRYPTION_KEY", "PMDC_ENCRYPTION_KEY", "CNIC_LOOKUP_HMAC_KEY"]) {
    const prodValue = source[k];
    if (prodValue && local.includes(prodValue)) errors.push(`${k} is identical to a key in the local .env (testing). Production keys must be separate.`);
  }
}
if (errors.length) fail(`Configuration refused:\n  - ${[...new Set(errors)].join("\n  - ")}`);

// ---- Netlify CLI, run WITHOUT a shell (secret values never pass through shell quoting) ----
function netlifyCliEntry() {
  const cache = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "npm-cache", "_npx");
  const found = [];
  for (const d of existsSync(cache) ? readdirSync(cache) : []) {
    const pkg = path.join(cache, d, "node_modules", "netlify-cli", "package.json");
    if (existsSync(pkg)) found.push({ dir: path.dirname(pkg), version: JSON.parse(readFileSync(pkg, "utf8")).version });
  }
  found.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  if (!found.length) fail("Netlify CLI not found in the npx cache. Run `npx netlify-cli --version` once, then retry.");
  return path.join(found[0].dir, "bin", "run.js");
}
const NETLIFY = netlifyCliEntry();
const netlify = (cliArgs) => spawnSync(process.execPath, [NETLIFY, ...cliArgs], { encoding: "utf8", shell: false });

const api = (method, data) => netlify(["api", method, "--data", JSON.stringify(data)]);
function readSite() {
  const st = api("getSite", { site_id: `${site}.netlify.app` });
  try {
    return JSON.parse(st.stdout.slice(st.stdout.indexOf("{")));
  } catch {
    return fail("Could not read the Netlify site (is the CLI logged in, and is the site name right?).");
  }
}
function readRemote(siteInfo) {
  const ev = api("getEnvVars", { account_id: siteInfo.account_id, site_id: siteInfo.id });
  try {
    return JSON.parse(ev.stdout.slice(ev.stdout.indexOf("[")));
  } catch {
    return fail("Could not read the site's environment variables.");
  }
}

if (VERIFY) {
  const siteInfo = readSite();
  const remote = readRemote(siteInfo);
  console.log(`Verifying Netlify site "${siteInfo.name}" (${siteInfo.ssl_url})\n`);
  let problems = 0;
  for (const [k, v, isSecret] of vars) {
    const r = remote.find((x) => x.key === k);
    const prod = r?.values.find((x) => x.context === "production" || x.context === "all");
    const scopeOk = r && r.scopes.includes("functions");
    const wantSecret = FREE_PLAN ? false : isSecret;
    let valueOk;
    if (!prod) valueOk = false;
    else if (r.is_secret) valueOk = true; // Netlify never returns secret values
    else valueOk = prod.value === v;
    const ok = r && prod && scopeOk && valueOk && Boolean(r.is_secret) === wantSecret;
    if (!ok) problems += 1;
    const detail = !r ? "MISSING" : `context ${r.values.map((x) => x.context).join(",")}; scopes ${r.scopes.join(",")}${r.is_secret ? "; secret (value hidden by Netlify)" : valueOk ? "; value matches (not shown)" : "; VALUE DIFFERS"}${Boolean(r.is_secret) !== wantSecret ? "; SECRET FLAG WRONG" : ""}`;
    console.log(`  ${ok ? "✓" : "✗"} ${k.padEnd(27)} ${detail}`);
  }
  const extra = remote.filter((r) => !vars.some(([k]) => k === r.key)).map((r) => `${r.key}${r.is_secret ? " (secret)" : ""}`);
  console.log(`  Other variables on the site: ${extra.join(", ") || "none"}`);
  const hasResend = remote.some((r) => r.key === "RESEND_API_KEY");
  // Readiness exactly as the deployed server would report it.
  const { readinessReport } = await import("../../server/lib/readiness.mjs");
  const deployed = readEnv({ ...source, CONTEXT: "production", ...(hasResend ? { RESEND_API_KEY: "re_presentbutnotread" } : {}) });
  const report = readinessReport(deployed, withEmail ? "resend" : "disabled", {});
  console.log(`\nProduction readiness (as the server will report it): ${report.ready ? "READY" : "NOT READY"}`);
  for (const c of report.checks) console.log(`  ${c.status === "ok" ? "✓" : c.status === "warning" ? "!" : "✗"} ${c.label}: ${c.detail}`);
  process.exit(problems ? 1 : 0);
}

console.log(`${APPLY ? "Applying" : "DRY RUN (add --apply to write)"}: Netlify site "${site}", context production\n`);
for (const [k, v, isSecret, from] of vars) {
  const shown = isSecret || k === "SUPABASE_ANON_KEY" ? `(${isSecret ? "secret" : "public key"}, from ${from})` : v;
  console.log(`  ${k.padEnd(27)} ${shown}${isSecret ? (FREE_PLAN ? "  [Free plan: ordinary variable]" : "  [stored as Netlify secret]") : ""}`);
}
console.log(`  ${"RESEND_API_KEY".padEnd(27)} (set it yourself in the Netlify dashboard${FREE_PLAN ? "" : ", marked secret"})`);
if (!withEmail) console.log(`  ${"EMAIL_MODE / EMAIL_FROM / EMAIL_REPLY_TO".padEnd(27)} (not set: email stays disabled until you provide the sender and reply-to)`);
if (!adminEmail || adminEmail === true) console.log(`  ${"ADMIN_NOTIFICATION_EMAIL".padEnd(27)} (not set: alerts off until configured here or in Admin → Settings)`);

console.log(FREE_PLAN ? "\n  Mode: Free plan: all contexts, all scopes, no secret flag." : "\n  Mode: production context, functions scope, secrets flagged.");
if (!APPLY) process.exit(0);

const redact = (text) => vars.filter(([, , s]) => s).reduce((t, [, v]) => t.split(v).join("[secret]"), String(text || "")).split(anon).join("[anon key]");
// Through the API, not `env:set`, which exits 0 without reporting API errors.
const siteInfo = readSite();
const existing = new Set(readRemote(siteInfo).map((r) => r.key));
const ids = { account_id: siteInfo.account_id, site_id: siteInfo.id };
for (const [k, v, isSecret] of vars) {
  const body = FREE_PLAN
    ? { key: k, values: [{ context: "all", value: v }] }
    : { key: k, scopes: ["functions"], is_secret: isSecret, values: [{ context: "production", value: v }] };
  const r = existing.has(k) ? api("updateEnvVar", { ...ids, key: k, body }) : api("createEnvVars", { ...ids, body: [body] });
  if (r.status !== 0) {
    const msg = redact(r.stderr || r.stdout).trim().split("\n")[0].slice(0, 200);
    fail(`Setting ${k} failed: ${msg}${/Forbidden|Unprocessable/.test(msg) && !FREE_PLAN ? " (on Netlify's Free plan, rerun with --free-plan)" : ""}`);
  }
  console.log(`  ✓ ${k}${existing.has(k) ? " (updated)" : ""}`);
}
console.log(`\nDone. Verify with --verify${FREE_PLAN ? " --free-plan" : ""}.${FREE_PLAN ? " Turn OFF deploy previews and branch deploys before any further deploy." : ""}`);

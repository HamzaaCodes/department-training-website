#!/usr/bin/env node
/**
 * Post-build audit of the static site in dist/ (run after `npm run build`):
 *
 *   1. Every internal link and #anchor resolves to a built page / element.
 *   2. ONE registration call-to-action: every registration link or button is
 *      labelled exactly "Register". Without an approved Google Form it is a
 *      button that opens the "Registration will open soon." dialog (present
 *      on the page); with one, it links to that form in a new tab. No links
 *      to the removed registration portal or admin panel, and no leftover
 *      workshop-registration wording.
 *   3. No development leftovers ship: localhost URLs, the Supabase testing
 *      project ref, placeholder senders, example.org addresses.
 *
 *   npm run check:links            (exit code 1 on any problem)
 *   npm run check:links -- --prod  (also fails on the placeholder site URL)
 */
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIST = path.join(ROOT, "dist");
const PROD = process.argv.includes("--prod");
const REGISTRATION_LABEL = "Register";
const PENDING_TITLE = "Registration will open soon.";
const PENDING_TEXT = "We are preparing the registration form. Please check back soon for updates.";
// Same resolution as the site build (src/lib/registrationForm.js).
const { resolveRegistrationFormUrl } = await import("../src/lib/registrationForm.js");
const { registration } = await import("../src/data/siteConfig.js");
const FORM_URL = resolveRegistrationFormUrl(process.env, registration.formUrl);
// Wording of the removed workshop registration portal / admin panel.
const REMOVED_WORDING = [
  /workshop registration/i,
  /register for (a |the )?workshop/i,
  /workshop application/i,
  /apply (online )?for (a |the )?workshop/i,
  /seat availability|seats? (left|remaining|available)/i,
  /how to register/i,
  /admin (panel|dashboard|login|portal)/i,
];
const TESTING_PROJECT_REF = "ubnhadwbohevigjwnuse";

if (!existsSync(DIST)) {
  console.error("dist/ not found: run `npm run build` first.");
  process.exit(1);
}

const problems = [];
const pages = new Map(); // url path → { file, html, ids }

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(DIST);
for (const file of files.filter((f) => f.endsWith(".html"))) {
  const rel = "/" + path.relative(DIST, file).split(path.sep).join("/");
  const url = rel.endsWith("/index.html") ? rel.slice(0, -"index.html".length) : rel;
  const html = readFileSync(file, "utf8");
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  pages.set(url, { file, html, ids });
}

function resolvePage(urlPath) {
  const clean = urlPath.split("?")[0];
  if (pages.has(clean)) return clean;
  if (pages.has(clean + "/")) return clean + "/";
  if (pages.has(clean + ".html")) return clean + ".html";
  return null;
}
const isStaticAsset = (p) => existsSync(path.join(DIST, decodeURIComponent(p.split("?")[0])));
const text = (inner) => inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

let linkCount = 0;
let registrationCtas = 0;
const visibleText = (html) =>
  text(html.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ").replace(/<span class="sr-only">[\s\S]*?<\/span>/g, " "));
for (const [pageUrl, { html, ids }] of pages) {
  // ---- removed features: no wording left -------------------------------------
  const pageText = visibleText(html) + " " + [...html.matchAll(/<(title|meta)\b[^>]*?(?:content="([^"]*)")?[^>]*>([^<]*)/gi)].map((m) => `${m[2] || ""} ${m[3] || ""}`).join(" ");
  for (const re of REMOVED_WORDING) {
    const hit = pageText.match(re);
    if (hit) problems.push(`Removed-feature wording "${hit[0]}" on ${pageUrl}`);
  }

  // ---- registration buttons (no form configured) -----------------------------
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const attrs = m[1];
    const label = text(m[2]);
    const isRegister = /data-register=/.test(attrs) || /\bregist(er|ration)\b/i.test(label);
    if (!isRegister) continue;
    registrationCtas += 1;
    const where = `${pageUrl} → button "${label.slice(0, 60)}"`;
    if (label !== REGISTRATION_LABEL) problems.push(`Registration button must be labelled "${REGISTRATION_LABEL}": ${where}`);
    if (!/data-register="pending"/.test(attrs)) problems.push(`Registration button is not wired to the pending dialog: ${where}`);
    if (FORM_URL) problems.push(`A Google Form is configured but a pending Register button was built: ${where}`);
    if (!ids.has("register-dialog")) problems.push(`Register button without the "Registration will open soon." dialog: ${where}`);
  }
  if (ids.has("register-dialog")) {
    const dlg = (html.match(/<dialog\b[^>]*id="register-dialog"[\s\S]*?<\/dialog>/) || [""])[0];
    if (!dlg.includes(PENDING_TITLE) || !dlg.includes(PENDING_TEXT)) problems.push(`Register dialog text is wrong on ${pageUrl}`);
    if (!/aria-labelledby="register-dialog-title"/.test(dlg)) problems.push(`Register dialog is missing aria-labelledby on ${pageUrl}`);
  }

  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    const attrs = m[1];
    const href = (attrs.match(/\shref="([^"]*)"/) || [])[1];
    if (href === undefined) continue;
    linkCount += 1;
    const label = text(m[2].replace(/<span class="sr-only">[\s\S]*?<\/span>/g, " "));
    const where = `${pageUrl} → "${label.slice(0, 60)}" (${href})`;
    const hrefPath = href.split(/[?#]/)[0];

    // ---- removed routes -----------------------------------------------------------
    if (/^\/(admin|registration|register|api)(\/|$)/.test(hrefPath)) problems.push(`Link to a removed route: ${where}`);

    // ---- one registration call-to-action ---------------------------------------
    const isForm = /docs\.google\.com\/forms|forms\.gle/i.test(href);
    const isRegister = isForm || /data-register=/.test(attrs) || /\bregist(er|ration)\b/i.test(label);
    if (isRegister && !/privacy/.test(pageUrl + href)) {
      registrationCtas += 1;
      if (!FORM_URL || href !== FORM_URL.replace(/&/g, "&amp;") || label !== REGISTRATION_LABEL) {
        problems.push(`Registration link must be "${REGISTRATION_LABEL}" → the approved Google Form: ${where}`);
      } else if (!/target="_blank"/.test(attrs) || !/rel="noopener noreferrer"/.test(attrs)) {
        problems.push(`Registration link must open in a new tab with rel="noopener noreferrer": ${where}`);
      }
    }

    // ---- internal link resolution -----------------------------------------------
    if (/^(https?:|mailto:|tel:|javascript:)/i.test(href)) continue;
    let [target, hash] = href.split("#");
    if (target === "") target = pageUrl;
    else if (!target.startsWith("/")) target = path.posix.join(path.posix.dirname(pageUrl), target);
    const resolved = resolvePage(target);
    if (!resolved) {
      if (!isStaticAsset(target)) problems.push(`Broken internal link: ${where}`);
      continue;
    }
    if (hash && !pages.get(resolved).ids.has(hash) && hash !== "top") {
      problems.push(`Missing anchor #${hash}: ${where}`);
    }
  }
}

// ---- removed pages and functions must not be built --------------------------------
for (const url of pages.keys()) {
  if (/^\/(admin|registration)(\/|$)/.test(url)) problems.push(`Removed page was built: ${url}`);
}
if (registrationCtas === 0) problems.push("No Register button found in the build.");

// ---- development leftovers in anything that ships --------------------------------
const leftovers = [
  [/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, "localhost URL"],
  [new RegExp(TESTING_PROJECT_REF), "Supabase TESTING project reference"],
  [/your-verified-domain\.example|REPLACE_WITH/i, "placeholder value"],
  [/[a-z0-9._-]+@example\.(org|com)/i, "example.org/com email address"],
];
if (!FORM_URL) leftovers.push([/docs\.google\.com\/forms|forms\.gle\//i, "Google Form link (none is configured)"]);
if (PROD) leftovers.push([/your-site-name\.netlify\.app/i, "placeholder site URL (set site.url in src/data/siteConfig.js)"]);
for (const file of files.filter((f) => /\.(html|js|css|xml|txt|json|webmanifest)$/.test(f))) {
  const content = readFileSync(file, "utf8");
  for (const [re, what] of leftovers) {
    for (const hit of content.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))) {
      // Known, unused library default: @supabase/auth-js's fallback GoTrue URL
      // (the app always passes the real Supabase URL).
      const around = content.slice(Math.max(0, hit.index - 200), hit.index + 200);
      if (what === "localhost URL" && hit[0] === "http://localhost:9999" && around.includes("supabase.auth.token")) continue;
      problems.push(`${what} in ${path.relative(ROOT, file)}: "${hit[0]}"`);
      break; // one report per kind per file
    }
  }
}

console.log(`Checked ${pages.size} pages, ${linkCount} links, ${registrationCtas} Register buttons/links.`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log("✓ No broken internal links or anchors.");
console.log(
  FORM_URL
    ? `✓ Every registration call-to-action is "${REGISTRATION_LABEL}" → ${FORM_URL} (new tab).`
    : `✓ Every registration call-to-action is a "${REGISTRATION_LABEL}" button showing "${PENDING_TITLE}"`
);
console.log("✓ No links to removed registration or admin routes, and no removed-feature wording.");
console.log("✓ No localhost, testing-project, placeholder or example.org values in the build.");

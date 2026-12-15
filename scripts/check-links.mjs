#!/usr/bin/env node
/**
 * Post-build audit of the static site in dist/ (run after `npm run build`):
 *
 *   1. Every internal link and #anchor resolves to a built page / element.
 *   2. ONE registration journey: every registration link is exactly
 *      "Workshop Registration" → /registration/. No Google Form or other
 *      registration targets remain.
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
const REGISTRATION_URL = "/registration/";
const REGISTRATION_LABEL = "Workshop Registration";
// Informational link to the "How to Register" section (not a registration form).
const INFO_LINKS = new Set(["/#register"]);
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
let registrationLinks = 0;
for (const [pageUrl, { html, ids }] of pages) {
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    const attrs = m[1];
    const href = (attrs.match(/\shref="([^"]*)"/) || [])[1];
    if (href === undefined) continue;
    linkCount += 1;
    const label = text(m[2]);
    const where = `${pageUrl} → "${label.slice(0, 60)}" (${href})`;

    // ---- one registration journey ------------------------------------------
    const looksLikeRegistration =
      /docs\.google\.com\/forms|forms\.gle/i.test(href) ||
      /\/regist(er|ration)\/?$/.test(href.split(/[?#]/)[0]) ||
      (/\bregist(er|ration)\b/i.test(label) && !INFO_LINKS.has(href) && !/privacy|admin/i.test(pageUrl + href));
    if (looksLikeRegistration && !pageUrl.startsWith("/admin/")) {
      registrationLinks += 1;
      if (href !== REGISTRATION_URL || label !== REGISTRATION_LABEL) {
        // Allowed exception: the registration page's own "back"/progress UI is not a link.
        problems.push(`Registration link must be "${REGISTRATION_LABEL}" → ${REGISTRATION_URL}: ${where}`);
      }
    }

    // ---- internal link resolution -----------------------------------------------
    if (/^(https?:|mailto:|tel:|javascript:)/i.test(href)) continue;
    if (href.startsWith("/api/")) continue; // functions, not static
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

// ---- development leftovers in anything that ships --------------------------------
const leftovers = [
  [/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, "localhost URL"],
  [new RegExp(TESTING_PROJECT_REF), "Supabase TESTING project reference"],
  [/your-verified-domain\.example|REPLACE_WITH/i, "placeholder value"],
  [/[a-z0-9._-]+@example\.(org|com)/i, "example.org/com email address"],
  [/docs\.google\.com\/forms/i, "Google Form link"],
];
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

console.log(`Checked ${pages.size} pages, ${linkCount} links, ${registrationLinks} registration links.`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log("✓ No broken internal links or anchors.");
console.log(`✓ Every registration link is "${REGISTRATION_LABEL}" → ${REGISTRATION_URL}.`);
console.log("✓ No localhost, testing-project, placeholder or example.org values in the build.");

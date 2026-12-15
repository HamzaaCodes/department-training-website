/**
 * Registration detail URLs and routing contract.
 * Regression for: Review link / admin email → /admin/registrations/<uuid> → 404
 * under `netlify dev` (non-forced 200 rewrite ignored behind the Astro server).
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  REGISTRATION_DETAIL_PAGE,
  registrationDetailPath,
  registrationDetailUrl,
  registrationIdFromUrl,
} from "../../server/lib/admin-urls.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ID = "e60816c6-e5fa-4619-9028-19dbfabebf6e";
const at = (href) => {
  const u = new URL(href, "https://site.example");
  return { pathname: u.pathname, search: u.search };
};

describe("canonical detail URL", () => {
  it("is the static detail page with the id as a query parameter", () => {
    expect(registrationDetailPath(ID)).toBe(`/admin/registrations/view/?id=${ID}`);
    expect(registrationDetailUrl("https://wetlab.example.org/", ID)).toBe(`https://wetlab.example.org/admin/registrations/view/?id=${ID}`);
    expect(registrationDetailUrl("", ID)).toBe("");
  });

  it("points at a page that exists in the static build (no rewrite needed for direct navigation or refresh)", () => {
    expect(REGISTRATION_DETAIL_PAGE).toBe("/admin/registrations/view/");
    expect(existsSync(path.join(ROOT, "src/pages/admin/registrations/view.astro"))).toBe(true);
  });

  it("round-trips: the id in a generated link is the id the page loads", () => {
    expect(registrationIdFromUrl(at(registrationDetailPath(ID)))).toEqual({ id: ID });
  });
});

describe("registrationIdFromUrl", () => {
  it.each([
    [`/admin/registrations/view/?id=${ID}`, { id: ID }],
    [`/admin/registrations/view?id=${ID}`, { id: ID }],
    [`/admin/registrations/view/?id=${ID.toUpperCase()}`, { id: ID }],
    [`/admin/registrations/view/?id=${ID}&x=1#emails`, { id: ID }],
    // legacy links (earlier emails), reached through the forced rewrite
    [`/admin/registrations/${ID}`, { id: ID }],
    [`/admin/registrations/${ID}/`, { id: ID }],
    // not found states
    ["/admin/registrations/view/", { id: null, reason: "missing" }],
    ["/admin/registrations/view/?id=", { id: null, reason: "missing" }],
    ["/admin/registrations/view/?id=not-a-uuid", { id: null, reason: "invalid" }],
    ["/admin/registrations/view/?id=1%27%20or%201=1", { id: null, reason: "invalid" }],
    ["/admin/registrations/not-a-uuid", { id: null, reason: "invalid" }],
    [`/admin/registrations/${ID}x`, { id: null, reason: "invalid" }],
  ])("%s", (href, expected) => {
    expect(registrationIdFromUrl(at(href))).toEqual(expected);
  });
});

describe("routing configuration (netlify.toml)", () => {
  const toml = readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
  const rules = toml.split("[[redirects]]").slice(1).map((block) => {
    const get = (k) => (block.match(new RegExp(`^\\s*${k}\\s*=\\s*(.+)$`, "m")) || [])[1]?.replace(/^"|"$/g, "").trim();
    return { from: get("from"), to: get("to"), status: get("status"), force: get("force") };
  });

  it("legacy /admin/registrations/<id> links are rewritten (not redirected) to the detail page, FORCED", () => {
    const rule = rules.find((r) => r.from === "/admin/registrations/:id");
    // force = true: netlify dev ignores non-forced 200 rewrites to pages when
    // a framework dev server is running, which caused the 404.
    expect(rule).toEqual({ from: "/admin/registrations/:id", to: REGISTRATION_DETAIL_PAGE, status: "200", force: "true" });
  });

  it("no rule redirects the detail page to itself (no loops)", () => {
    for (const r of rules) expect(r.status === "200" || r.to !== REGISTRATION_DETAIL_PAGE).toBe(true);
  });
});

describe("no code generates the legacy detail URL", () => {
  function files(dir) {
    return readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(m?js|astro)$/.test(f) ? [p] : [];
    });
  }
  it("all links and emails use registrationDetailPath / registrationDetailUrl", () => {
    const offenders = [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "server"))].filter((f) =>
      /\/admin\/registrations\/\$\{/.test(readFileSync(f, "utf8"))
    );
    expect(offenders).toEqual([]);
  });
});

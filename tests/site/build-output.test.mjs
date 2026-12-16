/**
 * Builds the real site (astro build) three times into temporary folders and
 * checks the generated HTML:
 *   • no form configured     → every "Register" is a button that opens the
 *                              "Registration will open soon." dialog;
 *   • approved Google Form   → every "Register" links to it in a new tab;
 *   • unapproved URL         → treated as not configured (never a redirect).
 * Also checks that the workshop registration portal and admin panel are gone.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ASTRO = path.join(ROOT, "node_modules", "astro", "bin", "astro.mjs");
// Synthetic test identifier only: not a real form.
const TEST_FORM = "https://docs.google.com/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform";
const EVIL = "https://evil.example/phish";
const PAGES = ["index.html", "privacy/index.html", "credits/index.html", "404.html"];

const tmp = mkdtempSync(path.join(tmpdir(), "wetlab-build-"));
const builds = {};

function build(name, formUrl) {
  const outDir = path.join(tmp, name);
  const env = { ...process.env };
  delete env.PUBLIC_REGISTRATION_FORM_URL;
  if (formUrl !== undefined) env.PUBLIC_REGISTRATION_FORM_URL = formUrl;
  const r = spawnSync(process.execPath, [ASTRO, "build", "--outDir", outDir], { cwd: ROOT, env, encoding: "utf8", timeout: 180000 });
  if (r.status !== 0) throw new Error(`astro build (${name}) failed:\n${r.stdout}\n${r.stderr}`);
  const read = (p) => readFileSync(path.join(outDir, p), "utf8");
  builds[name] = { outDir, read };
}

const registerButtons = (html) => [...html.matchAll(/<button\b([^>]*data-register="pending"[^>]*)>([\s\S]*?)<\/button>/g)];
const registerLinks = (html) => [...html.matchAll(/<a\b([^>]*data-register="form"[^>]*)>([\s\S]*?)<\/a>/g)];
const visible = (inner) => inner.replace(/<span class="sr-only">[\s\S]*?<\/span>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const allFiles = (dir) => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? allFiles(path.join(dir, f)) : [path.join(dir, f)]));

beforeAll(() => {
  build("default");
  build("configured", TEST_FORM);
  build("invalid", EVIL);
}, 600000);

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("Register button: no form configured", () => {
  it.each(PAGES)("%s: every registration CTA is a 'Register' button wired to the dialog", (page) => {
    const html = builds.default.read(page);
    const buttons = registerButtons(html);
    expect(buttons.length).toBeGreaterThan(0); // at least the header button
    for (const [, attrs, inner] of buttons) {
      expect(visible(inner)).toBe("Register");
      expect(attrs).toMatch(/type="button"/);
      expect(attrs).toMatch(/aria-haspopup="dialog"/);
      expect(attrs).toMatch(/aria-controls="register-dialog"/);
    }
    expect(registerLinks(html)).toHaveLength(0);
  });

  it("the homepage has Register in the header, hero and training card", () => {
    const html = builds.default.read("index.html");
    expect(registerButtons(html)).toHaveLength(3);
    expect(html).toMatch(/<nav id="site-nav"[\s\S]*?data-register="pending"[\s\S]*?<\/nav>/);
    expect(html).toMatch(/class="hero__actions"[\s\S]*?data-register="pending"/);
    expect(html).toMatch(/program-card__cta[^"]*"[^>]*data-register="pending"|data-register="pending"[^>]*program-card__cta/);
  });

  it.each(PAGES)("%s: has one accessible 'Registration will open soon.' dialog", (page) => {
    const html = builds.default.read(page);
    const dialogs = [...html.matchAll(/<dialog\b([^>]*)>([\s\S]*?)<\/dialog>/g)].filter(([, a]) => a.includes('id="register-dialog"'));
    expect(dialogs).toHaveLength(1);
    const [, attrs, body] = dialogs[0];
    expect(attrs).toMatch(/aria-labelledby="register-dialog-title"/);
    expect(attrs).toMatch(/aria-describedby="register-dialog-text"/);
    expect(body).toMatch(/<h2[^>]*id="register-dialog-title"[^>]*>Registration will open soon\.<\/h2>/);
    expect(body).toContain("We are preparing the registration form. Please check back soon for updates.");
    expect(body).toMatch(/<button[^>]*data-register-close[^>]*>Close<\/button>/);
    expect(body).toMatch(/aria-label="Close"/);
  });

  it("ships no Google Form link anywhere", () => {
    for (const f of allFiles(builds.default.outDir).filter((f) => /\.(html|js|xml|txt)$/.test(f))) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/docs\.google\.com\/forms|forms\.gle\//);
    }
  });
});

describe("Register button: approved Google Form configured", () => {
  it.each(PAGES)("%s: every Register opens the form in a new tab; no dialog", (page) => {
    const html = builds.configured.read(page);
    const links = registerLinks(html);
    expect(links.length).toBeGreaterThan(0);
    for (const [, attrs, inner] of links) {
      expect(visible(inner)).toBe("Register");
      expect(attrs).toContain(`href="${TEST_FORM}"`);
      expect(attrs).toMatch(/target="_blank"/);
      expect(attrs).toMatch(/rel="noopener noreferrer"/);
    }
    expect(inner(html)).toContain("(opens in a new tab)");
    expect(registerButtons(html)).toHaveLength(0);
    expect(html).not.toContain('id="register-dialog"');
  });

  function inner(html) {
    return registerLinks(html).map((m) => m[2]).join(" ");
  }
});

describe("Register button: unapproved URL is ignored", () => {
  it.each(PAGES)("%s: falls back to the dialog and never links to the URL", (page) => {
    const html = builds.invalid.read(page);
    expect(html).not.toContain("evil.example");
    expect(registerLinks(html)).toHaveLength(0);
    expect(registerButtons(html).length).toBeGreaterThan(0);
    expect(html).toContain('id="register-dialog"');
  });
});

describe("removed workshop registration portal and admin panel", () => {
  it("builds no /registration or /admin pages", () => {
    const { outDir } = builds.default;
    for (const p of ["registration", "admin", "registration/index.html", "registration/success/index.html", "admin/index.html", "admin/login/index.html"]) {
      expect(existsSync(path.join(outDir, p)), p).toBe(false);
    }
  });

  it.each(PAGES)("%s: no links to removed routes and no removed wording", (page) => {
    const html = builds.default.read(page);
    expect(html).not.toMatch(/href="\/(admin|registration|register|api)(\/|"|\?|#)/);
    expect(html).not.toMatch(/href="\/#register"/);
    expect(html).not.toMatch(/Workshop Registration|How to Register|seat availability|data-availability|Admin (panel|dashboard|login)/i);
  });

  it("ships no backend URLs, keys or admin code in any built file", () => {
    for (const f of allFiles(builds.default.outDir).filter((f) => /\.(html|js|css|json|xml|txt|webmanifest)$/.test(f))) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/\.supabase\.co|SUPABASE_|service_role|eyJhbGciOi|sb_secret_|createClient\(|\/api\/admin|admin-config/);
    }
  });

  it("sitemap lists only public pages; robots.txt allows crawling", () => {
    const sitemap = readFileSync(path.join(builds.default.outDir, "sitemap-0.xml"), "utf8");
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
    expect(locs).toEqual([
      "https://ophthalmicwetlabnmc.netlify.app/",
      "https://ophthalmicwetlabnmc.netlify.app/credits/",
      "https://ophthalmicwetlabnmc.netlify.app/privacy/",
    ]);
    const robots = readFileSync(path.join(builds.default.outDir, "robots.txt"), "utf8");
    expect(robots).toMatch(/Allow: \//);
    expect(robots).not.toMatch(/Disallow: \/\s*$/m);
    expect(robots).toContain("Sitemap: https://ophthalmicwetlabnmc.netlify.app/sitemap-index.xml");
  });

  it("public pages are indexable with canonical URLs; only 404 is noindex", () => {
    for (const [page, canonical] of [["index.html", "/"], ["privacy/index.html", "/privacy/"], ["credits/index.html", "/credits/"]]) {
      const html = builds.default.read(page);
      expect(html, page).not.toMatch(/name="robots" content="noindex/);
      expect(html).toContain(`<link rel="canonical" href="https://ophthalmicwetlabnmc.netlify.app${canonical}"`);
      expect(html).toMatch(/<meta name="description" content="[^"]{20,}"/);
      expect(html).toMatch(/<meta property="og:title"/);
    }
    expect(builds.default.read("404.html")).toMatch(/name="robots" content="noindex/);
  });

  it("netlify.toml sends former admin/API routes to 404 and old registration URLs home", () => {
    const toml = readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
    const rules = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"\s+to = "([^"]+)"\s+status = (\d+)/g)].map((m) => [m[1], m[2], Number(m[3])]);
    expect(rules).toEqual(
      expect.arrayContaining([
        ["/admin", "/404.html", 404],
        ["/admin/*", "/404.html", 404],
        ["/api/*", "/404.html", 404],
        ["/registration", "/", 301],
        ["/registration/*", "/", 301],
        ["/register", "/", 301],
        ["/register/*", "/", 301],
      ])
    );
  });

  it("only the scheduled maintenance functions remain (no HTTP endpoints)", () => {
    const fns = readdirSync(path.join(ROOT, "netlify", "functions")).sort();
    expect(fns).toEqual(["process-email-queue.mjs", "purge-expired-data.mjs"]);
    for (const f of fns) {
      const src = readFileSync(path.join(ROOT, "netlify", "functions", f), "utf8");
      expect(src).toMatch(/schedule:/);
      expect(src).not.toMatch(/path:/);
    }
  });
});

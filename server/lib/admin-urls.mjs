/**
 * Admin URLs shared by the browser (admin scripts) and the server (emails).
 * Pure module: no Node or DOM APIs.
 *
 * Canonical registration detail URL:  /admin/registrations/view/?id=<uuid>
 *   The path is a real static page (src/pages/admin/registrations/view.astro),
 *   so direct navigation and refresh work on any static host, in
 *   `netlify dev` (behind the Astro dev server) and in production, without
 *   relying on a rewrite rule.
 *
 * Legacy form:  /admin/registrations/<uuid>
 *   Used by earlier links/emails. Still supported through a FORCED rewrite in
 *   netlify.toml and recognised by registrationIdFromUrl(); never generated.
 */
export const REGISTRATION_DETAIL_PAGE = "/admin/registrations/view/";
export const REGISTRATIONS_LIST_PAGE = "/admin/registrations/";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Site-relative canonical detail URL for a registration id. */
export function registrationDetailPath(id) {
  return `${REGISTRATION_DETAIL_PAGE}?id=${encodeURIComponent(String(id ?? ""))}`;
}

/** Absolute canonical detail URL ("" when no base URL is configured). */
export function registrationDetailUrl(baseUrl, id) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  return base ? `${base}${registrationDetailPath(id)}` : "";
}

/**
 * Registration id from a detail-page URL (canonical ?id= or legacy path).
 * Returns { id } for a valid UUID (lower-cased), otherwise
 * { id: null, reason: "missing" | "invalid" }.
 */
export function registrationIdFromUrl({ pathname = "", search = "" } = {}) {
  const query = new URLSearchParams(search).get("id");
  let candidate = query;
  if (candidate === null) {
    const prefix = REGISTRATIONS_LIST_PAGE;
    const path = String(pathname).replace(/\/+$/, "");
    const rest = path.startsWith(prefix) ? path.slice(prefix.length) : "";
    // Legacy /admin/registrations/<uuid>; the page itself ("view") carries no id.
    candidate = rest && rest !== "view" && !rest.includes("/") ? decodeURIComponentSafe(rest) : null;
  }
  if (candidate === null || candidate.trim() === "") return { id: null, reason: "missing" };
  const trimmed = candidate.trim();
  return UUID_RE.test(trimmed) ? { id: trimmed.toLowerCase() } : { id: null, reason: "invalid" };
}

function decodeURIComponentSafe(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Registration form URL: the ONE place that decides where "Register" goes.
 *
 * The URL comes from the PUBLIC_REGISTRATION_FORM_URL environment variable
 * (Netlify → Site configuration → Environment variables), falling back to
 * `registration.formUrl` in src/data/siteConfig.js. It is used only if it is an
 * HTTPS Google Forms address; anything else (missing, empty, malformed, another
 * site, http://, credentials, odd ports…) is ignored and the "Registration will
 * open soon" message is shown instead. This prevents open redirects to
 * arbitrary sites.
 */

/** Hosts that serve Google Forms, with the path each must start with. */
const ALLOWED = [
  { host: "docs.google.com", path: /^\/forms\/(u\/\d+\/)?d\/(e\/)?[A-Za-z0-9_-]{10,}(\/(viewform|formResponse))?\/?$/ },
  { host: "forms.gle", path: /^\/[A-Za-z0-9_-]{6,}\/?$/ },
];

/**
 * Return the normalised Google Forms URL, or "" if `value` is not an approved
 * HTTPS Google Forms URL.
 * @param {unknown} value
 * @returns {string}
 */
export function approvedFormUrl(value) {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  if (!raw || raw.length > 2048 || /[\s<>"'`\\]/.test(raw)) return "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "";
  }
  if (url.protocol !== "https:") return "";
  if (url.username || url.password || url.port) return "";
  const host = url.hostname.toLowerCase();
  const rule = ALLOWED.find((r) => r.host === host);
  if (!rule || !rule.path.test(url.pathname)) return "";
  url.hash = "";
  return url.href;
}

/**
 * Resolve the registration form URL from the environment, then the config.
 * @param {Record<string, string | undefined>} env
 * @param {string} [configured]
 */
export function resolveRegistrationFormUrl(env, configured = "") {
  const fromEnv = env?.PUBLIC_REGISTRATION_FORM_URL;
  if (typeof fromEnv === "string" && fromEnv.trim() !== "") return approvedFormUrl(fromEnv);
  return approvedFormUrl(configured);
}

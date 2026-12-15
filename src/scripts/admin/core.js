/**
 * Admin client core: Supabase session, authenticated API calls, UI helpers.
 *
 * Security model: these pages contain NO data. Every piece of data comes from
 * /api/* functions that verify the Supabase session and admin role on the
 * server for every request. The client-side guard below only decides what to
 * render; it is not the security boundary.
 */
import { createClient } from "@supabase/supabase-js";
import { el } from "../availability.js";

export { el };

// Mobile sidebar toggle (kept here, not inline, so a strict CSP can be used).
const menuBtn = document.querySelector("[data-adm-menu]");
menuBtn?.addEventListener("click", () => {
  const open = document.body.classList.toggle("adm-nav-open");
  menuBtn.setAttribute("aria-expanded", String(open));
});

let supabasePromise;

let configPromise;

/** Public admin client config (Supabase URL/anon key, feature flags). */
export function getAdminConfig() {
  if (!configPromise) {
    configPromise = fetch("/api/admin-config", { headers: { Accept: "application/json" } }).then((r) =>
      r.ok ? r.json() : Promise.reject(new Error("config"))
    );
  }
  return configPromise;
}

export function getSupabase() {
  if (!supabasePromise) {
    supabasePromise = getAdminConfig()
      .then((cfg) => {
        if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error("not-configured");
        return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
        });
      });
  }
  return supabasePromise;
}

export async function getAccessToken() {
  const supabase = await getSupabase();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || null;
}

export function redirectToLogin() {
  const next = encodeURIComponent(location.pathname + location.search);
  location.replace(`/admin/login/?next=${next}`);
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.fields = body?.error?.fields;
  }
}

/** Authenticated API call. Redirects to login when the session is invalid. */
export async function api(path, { method = "GET", body, raw = false } = {}) {
  const token = await getAccessToken();
  if (!token) {
    redirectToLogin();
    throw new ApiError(401, {});
  }
  const res = await fetch(path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: raw ? "*/*" : "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    redirectToLogin();
    throw new ApiError(401, {});
  }
  if (raw) {
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new ApiError(res.status, data);
  return data;
}

/** Guard for every protected admin page. Resolves with the admin profile. */
export async function initAdminPage() {
  const shell = document.querySelector("[data-admin-shell]");
  try {
    const supabase = await getSupabase();
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      redirectToLogin();
      return new Promise(() => {});
    }
    const me = await api("/api/admin-me");
    document.querySelectorAll("[data-admin-name]").forEach((n) => (n.textContent = me.admin.full_name));
    document.querySelectorAll("[data-admin-role]").forEach((n) => (n.textContent = me.admin.role));
    showEmailModeBanner(me.email_setup === "pending" ? "pending" : me.email_mode);
    // Sign-out navigates via the SIGNED_OUT listener below (single redirect).
    document.querySelectorAll("[data-logout]").forEach((btn) =>
      btn.addEventListener("click", () => supabase.auth.signOut())
    );
    supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") location.replace("/admin/login/");
    });
    shell?.classList.remove("is-loading");
    return me.admin;
  } catch (err) {
    shell?.classList.remove("is-loading");
    const main = document.querySelector("[data-admin-main]");
    const message =
      err.status === 403
        ? "This account is not authorised to use the admin dashboard."
        : err.message === "not-configured"
          ? "The admin portal is not configured yet (Supabase environment variables are missing)."
          : "The admin dashboard could not be loaded. Please refresh the page.";
    if (main) main.replaceChildren(el("div", { class: "adm-empty adm-empty--error" }, el("h2", { text: "Access unavailable" }), el("p", { text: message })));
    if (err.status === 403) {
      const supabase = await getSupabase().catch(() => null);
      await supabase?.auth.signOut();
    }
    throw err;
  }
}

const EMAIL_MODE_BANNERS = {
  mock: ["mock", "Mock email mode: emails are saved to the local .mail-outbox folder and are NOT delivered to anyone."],
  pending: ["disabled", "Email setup pending: no emails are being sent yet. Applications are still accepted and reviewed as normal; every email is kept as \"Not sent\" on its registration and can be sent once email is configured (Settings → System status)."],
  disabled: ["disabled", "Email delivery is disabled: EMAIL_MODE has an unrecognised value. Emails stay in the outbox as failed until it is fixed (Settings → System status)."],
};

function showEmailModeBanner(mode) {
  const banner = document.querySelector("[data-email-mode-banner]");
  const entry = EMAIL_MODE_BANNERS[mode];
  if (!banner || !entry) return;
  banner.textContent = entry[1];
  banner.dataset.mode = entry[0];
  banner.hidden = false;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------
export const STATUS_LABELS = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  WAITLISTED: "Waitlisted",
  CANCELLED: "Cancelled",
  COMPLETED: "Completed",
};

export function statusPill(status) {
  return el("span", { class: `status-pill status-pill--${String(status || "").toLowerCase()}`, text: STATUS_LABELS[status] || status });
}

const EMAIL_STATUS = { draft: "Draft (not sent)", queued: "Queued", sending: "Sending…", sent: "Sent", failed: "Failed", cancelled: "Discarded" };
export function emailStatusPill(status, providerMessageId, error) {
  const mock = status === "sent" && String(providerMessageId || "").startsWith("mock_");
  const setupPending = status === "failed" && String(error || "").startsWith("Email setup pending");
  return el("span", {
    class: `status-pill status-pill--email-${mock ? "mock" : setupPending ? "draft" : status}`,
    text: mock ? "Sent (mock, not delivered)" : setupPending ? "Not sent (email setup pending)" : EMAIL_STATUS[status] || status,
  });
}

export function formatDate(value, withTime = true) {
  if (!value) return "—";
  const d = new Date(value);
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

export function humanize(code) {
  return String(code || "")
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------
// Toasts & dialogs
// ---------------------------------------------------------------------------
export function toast(message, tone = "success") {
  let region = document.querySelector("[data-adm-toasts]");
  if (!region) {
    region = el("div", { class: "adm-toasts", "data-adm-toasts": true, role: "status", "aria-live": "polite" });
    document.body.append(region);
  }
  const node = el("div", { class: `adm-toast adm-toast--${tone}`, text: message });
  region.append(node);
  setTimeout(() => node.classList.add("is-leaving"), 4500);
  setTimeout(() => node.remove(), 5000);
}

/**
 * Modal dialog. `content` is a Node; `actions` = [{label, tone, value}].
 * Resolves with the chosen action value (or null when dismissed).
 */
export function openDialog({ title, content, actions = [], wide = false }) {
  return new Promise((resolve) => {
    const dialog = el("dialog", { class: `adm-dialog${wide ? " adm-dialog--wide" : ""}`, "aria-labelledby": "adm-dialog-title" });
    const footer = el("div", { class: "adm-dialog__actions" });
    let result = null;
    for (const a of actions) {
      footer.append(
        el("button", {
          type: "button",
          class: `btn btn--sm ${a.tone === "secondary" ? "btn--outline" : a.tone === "danger" ? "btn--danger" : ""}`,
          text: a.label,
          onclick: async () => {
            if (a.onClick) {
              const keepOpen = await a.onClick(dialog);
              if (keepOpen === true) return;
            }
            result = a.value ?? a.label;
            dialog.close();
          },
        })
      );
    }
    dialog.append(
      el(
        "div",
        { class: "adm-dialog__head" },
        el("h2", { id: "adm-dialog-title", text: title }),
        el("button", { type: "button", class: "adm-dialog__close", "aria-label": "Close", text: "×", onclick: () => dialog.close() })
      ),
      el("div", { class: "adm-dialog__body" }, content),
      footer
    );
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function confirmAction({ title, message, confirmLabel = "Confirm", tone, withRemarks = false }) {
  const remarks = el("textarea", { class: "adm-input", rows: 3, maxLength: 5000, id: "dialog-remarks" });
  const content = el(
    "div",
    {},
    el("p", { text: message }),
    withRemarks ? el("label", { class: "adm-label", for: "dialog-remarks", text: "Remarks (optional, internal)" }) : null,
    withRemarks ? remarks : null
  );
  return openDialog({
    title,
    content,
    actions: [
      { label: "Cancel", tone: "secondary", value: null },
      { label: confirmLabel, tone, value: "confirm" },
    ],
  }).then((v) => (v === "confirm" ? { remarks: remarks.value } : null));
}

export function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    if (label) button.textContent = label;
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (button.dataset.label) button.textContent = button.dataset.label;
  }
}

export function uuid() {
  return crypto.randomUUID();
}

/** Download a file returned by an authenticated endpoint. */
export async function downloadFile(path, fallbackName) {
  const res = await api(path, { raw: true });
  const disposition = res.headers.get("content-disposition") || "";
  const match = /filename="([^"]+)"/.exec(disposition);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url });
  a.download = match ? match[1] : fallbackName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

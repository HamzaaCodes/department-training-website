import { initAdminPage, api, el, toast, setBusy, humanize, formatDate } from "./core.js";
import { DESIGNATIONS } from "../../../server/lib/validation.mjs";
import { registrationDetailPath } from "../../../server/lib/admin-urls.mjs";

const root = document.querySelector("[data-settings]");

const PLACEHOLDERS = [
  "participant_name", "application_reference", "registration_number", "workshop_name",
  "designation", "institution", "email", "mobile_number", "submitted_at", "dashboard_link (admin notification only)",
];

function field(label, node, hint) {
  if (!node.id) node.id = `s-${Math.random().toString(36).slice(2)}`;
  return el("div", {}, el("label", { class: "adm-label", for: node.id, text: label }), node, hint ? el("p", { class: "adm-hint", text: hint }) : null);
}

function input(value, attrs = {}) {
  const n = el("input", { class: "adm-input", ...attrs });
  n.value = value ?? "";
  return n;
}

function checkbox(label, checked) {
  const box = el("input", { type: "checkbox" });
  box.checked = Boolean(checked);
  return { box, node: el("label", { class: "choice" }, box, ` ${label}`) };
}

function settingCard(title, description, body, getValue, key) {
  const error = el("p", { class: "adm-error", role: "alert" });
  const save = el("button", { type: "button", class: "btn btn--sm", text: "Save" });
  save.addEventListener("click", async () => {
    error.textContent = "";
    setBusy(save, true, "Saving…");
    try {
      await api("/api/admin-settings", { method: "PATCH", body: { key, value: getValue() } });
      toast(`${title} saved.`);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      setBusy(save, false);
    }
  });
  return el("section", { class: "adm-card" }, el("div", { class: "adm-card__head" }, el("h2", { text: title })), description ? el("p", { class: "adm-muted", text: description }) : null, body, error, save);
}

const STATUS_TEXT = { ok: "OK", warning: "Check", error: "Action needed", pending: "Pending setup" };

function statusCard(status) {
  if (!status) return null;
  return el(
    "section",
    { class: "adm-card adm-status", "aria-labelledby": "status-title", "data-system-status": status.ready ? "ready" : status.only_email_pending ? "email-pending" : "not-ready" },
    el(
      "div",
      { class: "adm-card__head" },
      el("h2", { id: "status-title", text: "System status" }),
      el("span", {
        class: `status-pill status-pill--${status.ready ? "approved" : status.only_email_pending ? "waitlisted" : "pending"}`,
        text: status.ready ? "Ready" : status.only_email_pending ? "Ready except email (setup pending)" : "Configuration needed",
      })
    ),
    el("p", { class: "adm-muted", text: "Server configuration as seen by the live system. No secrets are shown." }),
    status.email_pending
      ? el(
          "div",
          { class: "adm-status__notice", role: "note", "data-email-pending": "" },
          el("strong", { text: "Email setup pending." }),
          el("span", {
            text: ` Registrations, reviews and approvals work normally, but no emails are sent: applicants get no acknowledgement or confirmation, and administrators get no alerts. Each email is kept as "Not sent" on its registration. Waiting for: ${status.pending_settings.join(", ")}.`,
          })
        )
      : null,
    el(
      "ul",
      { class: "adm-status__list" },
      ...status.checks.map((c) =>
        el(
          "li",
          { class: `adm-status__item adm-status__item--${c.status}`, "data-check": c.id },
          el("span", { class: "adm-status__label", text: c.label }),
          el("span", { class: "adm-status__detail", text: c.detail }),
          el("span", { class: "adm-status__badge", text: STATUS_TEXT[c.status] })
        )
      )
    )
  );
}

function render({ settings, templates, env_admin_notification_emails: envEmails, system_status: systemStatus }, activity) {
  const s = settings || {};

  // Notifications
  const emails = el("textarea", { class: "adm-input", rows: 2 });
  emails.value = (s.notifications?.admin_emails || []).join(", ");
  const notifications = settingCard(
    "Administrator notifications",
    `New-registration notifications go to these addresses. Leave empty to use the ADMIN_NOTIFICATION_EMAIL environment variable (currently: ${envEmails.join(", ") || "not set"}).`,
    field("Notification recipients (comma-separated)", emails),
    () => ({ admin_emails: emails.value.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean) }),
    "notifications"
  );

  // Reference format
  const rf = s.reference_format || {};
  const appPrefix = input(rf.application_prefix || "OWT", { maxlength: 8 });
  const regPrefix = input(rf.registration_prefix || "OWL", { maxlength: 8 });
  const padding = input(rf.padding || 5, { type: "number", min: 3, max: 8 });
  const sample = el("p", { class: "adm-hint" });
  const updateSample = () => {
    const y = new Date().getFullYear();
    const n = "1".padStart(Number(padding.value) || 5, "0");
    sample.textContent = `Examples: ${appPrefix.value.toUpperCase()}-${y}-${n} (application) · ${regPrefix.value.toUpperCase()}-${y}-${n} (confirmed registration)`;
  };
  [appPrefix, regPrefix, padding].forEach((n) => n.addEventListener("input", updateSample));
  updateSample();
  const reference = settingCard(
    "Reference numbers",
    "Numbers come from a database counter per year, so they never repeat even after the prefix changes.",
    el("div", { class: "adm-form-grid adm-form-grid--3" }, field("Application prefix", appPrefix), field("Registration number prefix", regPrefix), field("Digits", padding), el("div", { class: "adm-span-3" }, sample)),
    () => ({ application_prefix: appPrefix.value.trim().toUpperCase(), registration_prefix: regPrefix.value.trim().toUpperCase(), padding: Number(padding.value) }),
    "reference_format"
  );

  // Eligibility
  const el_ = s.eligibility || {};
  const foreign = checkbox("Accept passport / foreign national ID instead of a Pakistani CNIC", el_.accept_foreign_id);
  const pattern = input(el_.pmdc_pattern || "^[A-Z0-9][A-Z0-9/-]{2,19}$", { class: "adm-input adm-input--mono" });
  const hint = input(el_.pmdc_hint || "", { maxlength: 200 });
  const allowed = new Set(el_.allowed_designations || DESIGNATIONS.map((d) => d.value));
  const designationBoxes = DESIGNATIONS.map((d) => ({ value: d.value, ...checkbox(d.label, allowed.has(d.value)) }));
  const eligibility = settingCard(
    "Eligibility",
    "CNIC (or an accepted ID) and a PMDC registration number are always mandatory. These rules control the accepted formats and designations.",
    el(
      "div",
      { class: "adm-stack" },
      foreign.node,
      field("PMDC number pattern (regular expression, checked after converting to upper case)", pattern),
      field("PMDC hint shown to applicants", hint),
      el("fieldset", { class: "adm-fieldset" }, el("legend", { text: "Designations accepted" }), el("div", { class: "adm-inline" }, ...designationBoxes.map((d) => d.node)))
    ),
    () => ({ accept_foreign_id: foreign.box.checked, pmdc_pattern: pattern.value.trim(), pmdc_hint: hint.value.trim(), allowed_designations: designationBoxes.filter((d) => d.box.checked).map((d) => d.value) }),
    "eligibility"
  );

  // Duplicate policy
  const one = checkbox("Allow only one active application per person across all workshops", s.registration_policy?.one_active_application_per_person ?? true);
  const policy = settingCard(
    "Duplicate applications",
    "A person (matched by CNIC, PMDC number or email) can never hold two active applications for the same workshop. Rejected, cancelled or completed applications do not block a new application.",
    one.node,
    () => ({ one_active_application_per_person: one.box.checked }),
    "registration_policy"
  );

  // Retention
  const ret = s.retention || {};
  const regDays = input(ret.registration_days ?? 730, { type: "number", min: 30, max: 3650 });
  const logDays = input(ret.activity_log_days ?? 1095, { type: "number", min: 30, max: 3650 });
  const retention = settingCard(
    "Data retention",
    "A daily job permanently deletes registrations (with their encrypted CNIC/PMDC, history, emails and fee records) older than this period, except applications still pending or waitlisted.",
    el("div", { class: "adm-form-grid" }, field("Keep registrations for (days)", regDays), field("Keep admin activity logs for (days)", logDays)),
    () => ({ registration_days: Number(regDays.value), activity_log_days: Number(logDays.value) }),
    "retention"
  );

  // Templates
  const templateCards = templates.map((t) => {
    const subject = input(t.subject, { maxlength: 300 });
    const body = el("textarea", { class: "adm-input adm-input--mono", rows: 12, maxlength: 20000 });
    body.value = t.body;
    const error = el("p", { class: "adm-error", role: "alert" });
    const save = el("button", { type: "button", class: "btn btn--sm", text: "Save template" });
    save.addEventListener("click", async () => {
      error.textContent = "";
      setBusy(save, true, "Saving…");
      try {
        await api("/api/admin-settings", { method: "PATCH", body: { template: { email_type: t.email_type, subject: subject.value, body: body.value } } });
        toast("Template saved.");
      } catch (err) {
        error.textContent = err.message;
      } finally {
        setBusy(save, false);
      }
    });
    return el("details", { class: "adm-template" }, el("summary", {}, el("strong", { text: humanize(t.email_type) }), el("span", { class: "adm-muted", text: ` · ${t.subject}` })), field("Subject", subject), field("Body", body), error, save);
  });

  const templatesSection = el(
    "section",
    { class: "adm-card" },
    el("div", { class: "adm-card__head" }, el("h2", { text: "Email templates" })),
    el("p", { class: "adm-muted", text: "Default content for each email. Administrators can still edit every email before sending. Available placeholders:" }),
    el("p", { class: "adm-placeholders" }, ...PLACEHOLDERS.map((p) => el("code", { text: `{{${p}}}` }))),
    el("p", { class: "adm-hint", text: "CNIC and PMDC numbers are deliberately not available in templates." }),
    ...templateCards
  );

  const activitySection = el(
    "section",
    { class: "adm-card" },
    el("div", { class: "adm-card__head" }, el("h2", { text: "Recent administrator activity" })),
    activity.length
      ? el(
          "div",
          { class: "adm-table-wrap" },
          el(
            "table",
            { class: "adm-table" },
            el("thead", {}, el("tr", {}, ...["When", "Administrator", "Action", "Record"].map((h) => el("th", { scope: "col", text: h })))),
            el("tbody", {}, ...activity.map((a) =>
              el("tr", {},
                el("td", { text: formatDate(a.created_at) }),
                el("td", { text: a.admin_name || "—" }),
                el("td", { text: a.action }),
                el("td", {}, a.entity_type === "registration" && a.entity_id ? el("a", { href: registrationDetailPath(a.entity_id), text: "Open" }) : el("span", { text: a.entity_type })))))
          )
        )
      : el("p", { class: "adm-muted", text: "No activity yet." })
  );

  root.replaceChildren(...[statusCard(systemStatus), el("div", { class: "adm-grid-2" }, notifications, reference, eligibility, policy, retention), templatesSection, activitySection].filter(Boolean));
}

async function init() {
  await initAdminPage();
  const [data, activity] = await Promise.all([api("/api/admin-settings"), api("/api/admin-activity").catch(() => ({ items: [] }))]);
  render(data, activity.items || []);
}

init().catch(() => {});

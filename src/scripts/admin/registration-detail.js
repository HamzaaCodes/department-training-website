import {
  initAdminPage, api, el, statusPill, emailStatusPill, formatDate, humanize, toast, openDialog, confirmAction, setBusy, uuid, STATUS_LABELS,
} from "./core.js";
import { composeText } from "../../../server/lib/email-text.mjs";
import { DESIGNATIONS, TRAINING_YEARS, PHACO_LEVELS, labelFor } from "../../../server/lib/validation.mjs";
import { registrationIdFromUrl, registrationDetailPath, REGISTRATIONS_LIST_PAGE } from "../../../server/lib/admin-urls.mjs";

const root = document.querySelector("[data-detail]");
// Canonical /admin/registrations/view/?id=<uuid>, or a legacy /admin/registrations/<uuid> link.
const parsed = registrationIdFromUrl(location);
const id = parsed.id;

let details;
let sensitive = { revealed: false };
let workshops = [];

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------
function dl(rows) {
  return el("dl", { class: "adm-dl" }, ...rows.filter(Boolean).map(([k, v]) => el("div", {}, el("dt", { text: k }), el("dd", {}, v instanceof Node ? v : String(v ?? "—") || "—"))));
}

function card(title, body, { tools, id: cardId } = {}) {
  return el("section", { class: "adm-card", "aria-labelledby": cardId }, el("div", { class: "adm-card__head" }, el("h2", { id: cardId, text: title }), tools || null), body);
}

function actionButton(label, tone, onClick) {
  return el("button", { type: "button", class: `btn btn--sm ${tone || ""}`, text: label, onclick: (e) => onClick(e.currentTarget) });
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------
async function load() {
  details = await api(`/api/get-registration-details?id=${id}`);
  if (sensitive.revealed) sensitive = { revealed: false }; // re-hide after any reload
  render();
}

function render() {
  const r = details.registration;
  const w = details.workshop;
  document.title = `${r.application_reference} | Admin`;

  const header = el(
    "div",
    { class: "adm-detail-head" },
    el(
      "div",
      {},
      el("p", { class: "adm-eyebrow", text: `Application ${r.application_reference}` }),
      el("h2", { class: "adm-detail-head__name", text: r.full_name }),
      el(
        "p",
        { class: "adm-detail-head__meta" },
        statusPill(r.status),
        el("span", { text: w.name }),
        el("span", { text: `Submitted ${formatDate(r.submitted_at)}` }),
        r.registration_number ? el("span", { class: "adm-mono adm-regno", text: `Reg. No. ${r.registration_number}` }) : null
      )
    ),
    el("div", { class: "adm-detail-actions" }, ...statusActions(r))
  );

  const participant = card(
    "Participant information",
    dl([
      ["Full name", r.full_name],
      ["Father's name", r.father_name],
      ["Designation", r.designation_label],
      ["Year of training", r.training_year],
      ["Institution", r.institution],
      ["Mobile / WhatsApp", el("a", { href: `tel:${r.mobile_number}`, text: r.mobile_number })],
      ["Email", el("a", { href: `mailto:${r.email}`, text: r.email })],
      ["Declaration", r.declaration_accepted ? `Accepted ${formatDate(r.submitted_at)}` : "Not accepted"],
    ]),
    { id: "c-participant", tools: actionButton("Edit details", "btn--outline", openEditDialog) }
  );

  const identity = card(
    "Identity & PMDC (sensitive)",
    sensitive.revealed
      ? el(
          "div",
          {},
          dl([
            [sensitive.id_document_type === "FOREIGN_ID" ? "Passport / national ID" : "CNIC", el("span", { class: "adm-mono", text: sensitive.cnic })],
            ["PMDC registration number", el("span", { class: "adm-mono", text: sensitive.pmdc_number })],
          ]),
          el("p", { class: "adm-hint", text: "Revealed for this view only. This access has been logged." }),
          actionButton("Hide", "btn--outline", () => {
            sensitive = { revealed: false };
            render();
          })
        )
      : el(
          "div",
          {},
          el("p", { class: "adm-muted", text: "CNIC and PMDC numbers are encrypted and hidden by default. Revealing them is recorded in the activity log." }),
          actionButton("Reveal CNIC & PMDC", "btn--outline", async (btn) => {
            setBusy(btn, true, "Decrypting…");
            try {
              const res = await api(`/api/get-registration-details?id=${id}&reveal=1`);
              sensitive = res.sensitive;
              render();
            } catch (err) {
              toast(err.message, "error");
              setBusy(btn, false);
            }
          })
        ),
    { id: "c-identity" }
  );

  const session = card(
    "Session details",
    dl([
      ["Workshop", w.name],
      ["Phaco experience", labelFor(PHACO_LEVELS, r.phaco_experience)],
      ["Cases performed", r.cases_performed ?? "N/A"],
      ["What they hope to learn", el("span", { class: "adm-pre", text: r.learning_expectations || "—" })],
    ]),
    { id: "c-session" }
  );

  const history = card(
    "Status history",
    el(
      "ol",
      { class: "adm-timeline" },
      ...details.history.map((h) =>
        el(
          "li",
          {},
          el("div", { class: "adm-timeline__head" }, h.previous_status ? statusPill(h.previous_status) : null, h.previous_status ? el("span", { "aria-hidden": "true", text: "→" }) : null, statusPill(h.new_status)),
          el("small", { class: "adm-muted", text: `${formatDate(h.created_at)} · ${h.changed_by_name || "Public form"}` }),
          h.remarks ? el("p", { class: "adm-pre", text: h.remarks }) : null
        )
      )
    ),
    { id: "c-history" }
  );

  root.replaceChildren(
    header,
    el("div", { class: "adm-detail-grid" }, el("div", { class: "adm-col" }, participant, identity, session, history), el("div", { class: "adm-col" }, remarksCard(r), paymentCard(), emailsCard()))
  );
}

// ---------------------------------------------------------------------------
// Status actions
// ---------------------------------------------------------------------------
function statusActions(r) {
  const s = r.status;
  const out = [];
  if (s === "PENDING" || s === "WAITLISTED") out.push(actionButton(s === "WAITLISTED" ? "Approve (promote)" : "Approve", "btn--success", approve));
  if (s === "PENDING") out.push(actionButton("Waitlist", "btn--outline", () => changeStatus("waitlist", "Place on waitlist", "The applicant will be placed on the waitlist. A waitlist email draft will be prepared for you to review.")));
  if (s === "PENDING" || s === "WAITLISTED") out.push(actionButton("Reject", "btn--danger-outline", () => changeStatus("reject", "Reject application", "The application will be rejected. A rejection email draft will be prepared for you to review.", "btn--danger")));
  if (s === "APPROVED") out.push(actionButton("Mark completed", "btn--outline", () => changeStatus("complete", "Mark as completed", "Use after the participant has attended. Completed participants no longer occupy a seat for future sessions.")));
  if (s === "APPROVED" || s === "PENDING" || s === "WAITLISTED") {
    out.push(actionButton(s === "APPROVED" ? "Cancel approval" : "Cancel", "btn--danger-outline", () =>
      changeStatus("cancel", s === "APPROVED" ? "Cancel approval" : "Cancel application",
        s === "APPROVED" ? "The participant's seat will be released immediately. A cancellation email draft will be prepared for you to review." : "The application will be cancelled.", "btn--danger")));
  }
  if (s === "REJECTED" || s === "CANCELLED" || s === "WAITLISTED") out.push(actionButton("Reopen as pending", "btn--outline", () => changeStatus("reopen", "Reopen application", "The application will return to Pending review.")));
  return out;
}

async function approve(btn) {
  const w = details.workshop;
  const ws = workshops.find((x) => x.id === w.id);
  const seatInfo = ws ? ` Currently ${ws.approved} of ${ws.capacity} seats are approved.` : "";
  const ok = await confirmAction({
    title: "Approve application",
    message: `Approve ${details.registration.full_name} for ${w.name}? This confirms one seat and assigns a registration number.${seatInfo}`,
    confirmLabel: "Approve",
    withRemarks: true,
  });
  if (!ok) return;
  setBusy(btn, true, "Approving…");
  try {
    const res = await api("/api/admin-approve-registration", { method: "POST", body: { id, remarks: ok.remarks } });
    toast(`Approved. Registration number ${res.registration_number}.`);
    await refreshWorkshops();
    await load();
    const draft = details.emails.find((e) => e.id === res.email_log_id);
    if (draft) await openComposer({ email: draft, intro: "The seat is confirmed. Review and edit the confirmation email, then send it. Approval is already saved, whether or not the email is sent now." });
  } catch (err) {
    setBusy(btn, false);
    if (err.code === "CAPACITY_FULL") {
      const choice = await openDialog({
        title: "Workshop is full",
        content: el("p", { text: `${w.name} has no remaining seats, so this application cannot be approved. You can place it on the waitlist instead and approve it later if a seat becomes available.` }),
        actions: [
          { label: "Close", tone: "secondary", value: null },
          { label: "Place on waitlist", value: "waitlist" },
        ],
      });
      if (choice === "waitlist" && details.registration.status === "PENDING") await runStatus("waitlist", "Workshop full at time of approval");
    } else {
      toast(err.message, "error");
    }
  }
}

async function changeStatus(action, title, message, tone) {
  const ok = await confirmAction({ title, message, confirmLabel: title, tone: tone === "btn--danger" ? "danger" : undefined, withRemarks: true });
  if (!ok) return;
  await runStatus(action, ok.remarks);
}

async function runStatus(action, remarks) {
  try {
    const res = await api(`/api/admin-${action}-registration`, { method: "POST", body: { id, remarks } });
    toast(`Status changed to ${STATUS_LABELS[res.status]}.${res.seat_released ? " Seat released." : ""}`);
    await refreshWorkshops();
    await load();
    const draft = res.email_log_id && details.emails.find((e) => e.id === res.email_log_id);
    if (draft) await openComposer({ email: draft, intro: "Review the prepared email. You can edit it, send it now, or discard it." });
  } catch (err) {
    toast(err.message, "error");
  }
}

async function refreshWorkshops() {
  try {
    workshops = (await api("/api/admin-workshops")).workshops;
  } catch {
    workshops = [];
  }
}

// ---------------------------------------------------------------------------
// Remarks & payment
// ---------------------------------------------------------------------------
function remarksCard(r) {
  const area = el("textarea", { class: "adm-input", rows: 4, id: "admin-remarks", maxlength: 5000 });
  area.value = r.admin_remarks || "";
  const save = actionButton("Save remarks", "", async (btn) => {
    setBusy(btn, true, "Saving…");
    try {
      await api("/api/admin-update-registration", { method: "PATCH", body: { id, changes: { admin_remarks: area.value } } });
      toast("Remarks saved.");
      details.registration.admin_remarks = area.value;
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(btn, false);
    }
  });
  return card("Internal remarks", el("div", {}, el("label", { class: "sr-only", for: "admin-remarks", text: "Internal remarks" }), area, el("p", { class: "adm-hint", text: "Visible to administrators only. Never sent to the participant." }), save), { id: "c-remarks" });
}

function paymentCard() {
  const p = details.payment || {};
  const status = el("select", { class: "adm-input", id: "pay-status" }, el("option", { value: "UNPAID", text: "Unpaid" }), el("option", { value: "PAID", text: "Paid" }));
  status.value = p.payment_status || "UNPAID";
  const amount = el("input", { class: "adm-input", id: "pay-amount", type: "number", min: 0, step: "0.01", inputmode: "decimal" });
  amount.value = p.amount ?? "";
  const ref = el("input", { class: "adm-input", id: "pay-ref", type: "text", maxlength: 200 });
  ref.value = p.payment_reference || "";
  const remarks = el("textarea", { class: "adm-input", id: "pay-remarks", rows: 2, maxlength: 2000 });
  remarks.value = p.remarks || "";
  const save = actionButton("Save fee record", "", async (btn) => {
    setBusy(btn, true, "Saving…");
    try {
      await api("/api/admin-update-payment", {
        method: "POST",
        body: { registration_id: id, payment_status: status.value, amount: amount.value === "" ? null : amount.value, payment_reference: ref.value, remarks: remarks.value },
      });
      toast("Fee record saved.");
      await load();
    } catch (err) {
      toast(err.message, "error");
      setBusy(btn, false);
    }
  });
  return card(
    "Fee",
    el(
      "div",
      { class: "adm-form-grid" },
      el("div", {}, el("label", { class: "adm-label", for: "pay-status", text: "Fee status" }), status),
      el("div", {}, el("label", { class: "adm-label", for: "pay-amount", text: "Amount (PKR)" }), amount),
      el("div", { class: "adm-span-2" }, el("label", { class: "adm-label", for: "pay-ref", text: "Payment reference" }), ref),
      el("div", { class: "adm-span-2" }, el("label", { class: "adm-label", for: "pay-remarks", text: "Fee remarks (internal)" }), remarks),
      el("p", { class: "adm-hint adm-span-2", text: p.updated_at ? `Last updated ${formatDate(p.updated_at)}` : "Fees are optional and independent of approval." }),
      el("div", { class: "adm-span-2" }, save)
    ),
    { id: "c-fee" }
  );
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------
function emailsCard() {
  const items = details.emails;
  const list = items.length
    ? el(
        "ul",
        { class: "adm-emails" },
        ...items.map((e) => {
          const actions = [];
          if (["draft", "failed", "queued"].includes(e.delivery_status)) {
            actions.push(actionButton(e.delivery_status === "failed" ? "Edit & retry" : "Review & send", "", () => openComposer({ email: e })));
          } else {
            actions.push(actionButton("View", "btn--outline", () => viewEmail(e)));
          }
          return el(
            "li",
            { class: `adm-email adm-email--${e.delivery_status}` },
            el("div", { class: "adm-email__top" }, el("strong", { text: humanize(e.email_type) }), emailStatusPill(e.delivery_status, e.provider_message_id, e.error_message)),
            el("p", { class: "adm-email__subject", text: e.subject }),
            el("small", { class: "adm-muted", text: `${e.sent_at ? `Sent ${formatDate(e.sent_at)}` : `Created ${formatDate(e.created_at)}`} · ${e.recipient}${e.attempts ? ` · ${e.attempts} attempt(s)` : ""}` }),
            e.error_message && e.delivery_status === "failed" ? el("p", { class: "adm-error", text: e.error_message }) : null,
            el("div", { class: "adm-email__actions" }, ...actions)
          );
        })
      )
    : el("p", { class: "adm-muted", text: "No emails yet." });
  return card("Emails", list, { id: "c-emails", tools: actionButton("Compose email", "btn--outline", () => openComposer({ compose: true })) });
}

function viewEmail(e) {
  return openDialog({
    title: e.subject,
    wide: true,
    content: el("div", {}, el("p", { class: "adm-muted", text: `To: ${e.recipient} · ${humanize(e.email_type)} · ${e.sent_at ? formatDate(e.sent_at) : e.delivery_status}` }), el("pre", { class: "adm-email-preview", text: composeText(e.body_text, e.additional_instructions) })),
    actions: [{ label: "Close", tone: "secondary" }],
  });
}

const COMPOSE_TYPES = [
  ["CUSTOM", "Custom message"],
  ["CONFIRMATION", "Confirmation"],
  ["WAITLIST_PROMOTION", "Waitlist promotion"],
  ["WAITLIST", "Waitlisted"],
  ["REJECTION", "Rejection"],
  ["CANCELLATION", "Cancellation"],
  ["ACKNOWLEDGEMENT", "Acknowledgement (resend)"],
];

/** Editable email composer with live preview (drafts, retries, new emails). */
async function openComposer({ email, compose = false, intro } = {}) {
  const requestId = uuid();
  const subject = el("input", { class: "adm-input", id: "em-subject", type: "text", maxlength: 300 });
  const body = el("textarea", { class: "adm-input adm-input--mono", id: "em-body", rows: 14, maxlength: 20000 });
  const extra = el("textarea", { class: "adm-input", id: "em-extra", rows: 3, maxlength: 5000, placeholder: "e.g. Please arrive at Ward 15 by 8:30 AM and bring your CNIC." });
  const preview = el("pre", { class: "adm-email-preview", "aria-live": "polite" });
  const typeSelect = el("select", { class: "adm-input", id: "em-type" }, ...COMPOSE_TYPES.map(([v, l]) => el("option", { value: v, text: l })));
  const errorBox = el("p", { class: "adm-error", role: "alert" });

  if (email) {
    subject.value = email.subject;
    body.value = email.body_text;
    extra.value = email.additional_instructions || "";
  }
  const update = () => (preview.textContent = `Subject: ${subject.value}\n\n${composeText(body.value, extra.value)}`);
  [subject, body, extra].forEach((n) => n.addEventListener("input", update));
  update();

  typeSelect.addEventListener("change", async () => {
    if (typeSelect.value === "CUSTOM") return;
    try {
      const t = await api(`/api/admin-email-template?registration_id=${id}&type=${typeSelect.value}`);
      subject.value = t.subject;
      body.value = t.body_text;
      update();
    } catch (err) {
      errorBox.textContent = err.message;
    }
  });
  if (compose) {
    subject.value = "";
    body.value = `Dear ${details.registration.full_name},\n\n\n\nRegards,\n\nOphthalmic Wet Lab Registration Team\nDepartment of Ophthalmology\nNishtar Hospital, Multan`;
    update();
  }

  const content = el(
    "div",
    { class: "adm-composer" },
    intro ? el("p", { class: "adm-notice", text: intro }) : null,
    el(
      "div",
      { class: "adm-composer__grid" },
      el(
        "div",
        { class: "adm-composer__edit" },
        el("p", { class: "adm-muted", text: `To: ${email?.recipient || details.registration.email}` }),
        compose ? el("div", {}, el("label", { class: "adm-label", for: "em-type", text: "Start from template" }), typeSelect) : null,
        el("label", { class: "adm-label", for: "em-subject", text: "Subject" }),
        subject,
        el("label", { class: "adm-label", for: "em-body", text: "Message" }),
        body,
        el("label", { class: "adm-label", for: "em-extra", text: "Additional instructions (optional)" }),
        extra,
        errorBox
      ),
      el("div", { class: "adm-composer__preview" }, el("p", { class: "adm-label", text: "Preview" }), preview)
    )
  );

  const send = async (dialog) => {
    errorBox.textContent = "";
    if (!subject.value.trim() || !body.value.trim()) {
      errorBox.textContent = "Subject and message are required.";
      return true;
    }
    const btn = [...dialog.querySelectorAll(".adm-dialog__actions button")].find((b) => b.textContent.startsWith("Send"));
    setBusy(btn, true, "Sending…");
    try {
      const payload = email && !compose
        ? { action: "send", email_log_id: email.id, subject: subject.value, body_text: body.value, additional_instructions: extra.value }
        : { action: "compose", registration_id: id, client_request_id: requestId, email_type: typeSelect.value, subject: subject.value, body_text: body.value, additional_instructions: extra.value };
      const res = await api("/api/admin-send-email", { method: "POST", body: payload });
      if (res.delivered) toast("Email sent.");
      else toast(res.message, "warn");
      return false;
    } catch (err) {
      errorBox.textContent = err.message;
      setBusy(btn, false);
      return true;
    }
  };

  const actions = [{ label: email && !compose ? "Close (keep draft)" : "Close", tone: "secondary", value: null }];
  if (email && !compose && email.delivery_status !== "sent") {
    actions.push({
      label: "Discard draft",
      tone: "danger",
      onClick: async () => {
        try {
          await api("/api/admin-send-email", { method: "POST", body: { action: "discard", email_log_id: email.id } });
          toast("Draft discarded.");
        } catch (err) {
          errorBox.textContent = err.message;
          return true;
        }
        return false;
      },
    });
  }
  actions.push({ label: "Send email", onClick: send });
  await openDialog({ title: email && !compose ? `Email: ${humanize(email.email_type)}` : "Compose email", content, actions, wide: true });
  await load();
}

// ---------------------------------------------------------------------------
// Edit participant details
// ---------------------------------------------------------------------------
async function openEditDialog() {
  const r = details.registration;
  const fields = {};
  const input = (name, label, attrs = {}, value = r[name]) => {
    const node = el("input", { class: "adm-input", id: `ed-${name}`, name, ...attrs });
    node.value = value ?? "";
    fields[name] = node;
    return el("div", { class: attrs.wide ? "adm-span-2" : "" }, el("label", { class: "adm-label", for: `ed-${name}`, text: label }), node, el("p", { class: "adm-error", "data-err": name }));
  };
  const select = (name, label, options, value = r[name]) => {
    const node = el("select", { class: "adm-input", id: `ed-${name}`, name }, ...options.map(([v, l]) => el("option", { value: v, text: l })));
    node.value = value ?? "";
    fields[name] = node;
    return el("div", {}, el("label", { class: "adm-label", for: `ed-${name}`, text: label }), node, el("p", { class: "adm-error", "data-err": name }));
  };
  const learn = el("textarea", { class: "adm-input", id: "ed-learning_expectations", rows: 3, maxlength: 2000 });
  learn.value = r.learning_expectations || "";
  fields.learning_expectations = learn;

  const content = el(
    "form",
    { class: "adm-form-grid", onsubmit: (e) => e.preventDefault() },
    input("full_name", "Full name"),
    input("father_name", "Father's name"),
    select("designation", "Designation", DESIGNATIONS.map((d) => [d.value, d.label])),
    input("designation_other", "Designation (if Other)"),
    select("training_year", "Year of training", TRAINING_YEARS.map((y) => [y, y])),
    input("institution", "Institution"),
    input("mobile_number", "Mobile / WhatsApp"),
    input("email", "Email", { type: "email" }),
    select("workshop_id", "Workshop", workshops.map((w) => [w.id, `${w.name} (${w.approved}/${w.capacity})`])),
    select("phaco_experience", "Phaco experience", PHACO_LEVELS.map((p) => [p.value, p.label])),
    input("cases_performed", "Cases performed (blank = N/A)", { type: "number", min: 0 }),
    el("div", { class: "adm-span-2" }, el("label", { class: "adm-label", for: "ed-learning_expectations", text: "What they hope to learn" }), learn, el("p", { class: "adm-error", "data-err": "learning_expectations" })),
    el("fieldset", { class: "adm-fieldset adm-span-2" },
      el("legend", { text: "Correct identity details (leave blank to keep unchanged)" }),
      el("div", { class: "adm-form-grid" },
        select("id_document_type", "ID type", [["CNIC", "Pakistani CNIC"], ["FOREIGN_ID", "Passport / foreign ID"]], r.id_document_type),
        input("cnic", "New CNIC / ID number", { autocomplete: "off" }, ""),
        input("pmdc_number", "New PMDC number", { autocomplete: "off" }, ""))),
    el("p", { class: "adm-error adm-span-2", role: "alert", "data-err": "_form" })
  );

  const save = async () => {
    content.querySelectorAll("[data-err]").forEach((n) => (n.textContent = ""));
    const changes = {};
    for (const [name, node] of Object.entries(fields)) {
      const value = node.value.trim();
      if (name === "cnic" || name === "pmdc_number") {
        if (value) changes[name] = value;
        continue;
      }
      if (name === "id_document_type") continue;
      const original = r[name] === null || r[name] === undefined ? "" : String(r[name]);
      if (value !== original) changes[name] = name === "cases_performed" && value === "" ? null : value;
    }
    if (changes.cnic) changes.id_document_type = fields.id_document_type.value;
    if (!Object.keys(changes).length) return false;
    try {
      await api("/api/admin-update-registration", { method: "PATCH", body: { id, changes } });
      toast("Participant details updated.");
      await refreshWorkshops();
      await load();
      return false;
    } catch (err) {
      if (err.fields) for (const [k, msg] of Object.entries(err.fields)) {
        const box = content.querySelector(`[data-err="${k}"]`) || content.querySelector('[data-err="_form"]');
        box.textContent = msg;
      } else content.querySelector('[data-err="_form"]').textContent = err.message;
      return true;
    }
  };

  await openDialog({ title: "Edit participant details", content, wide: true, actions: [{ label: "Cancel", tone: "secondary" }, { label: "Save changes", onClick: save }] });
}

// ---------------------------------------------------------------------------
function showState(kind, title, message, { retry = false } = {}) {
  root.replaceChildren(
    el(
      "div",
      { class: "adm-empty adm-empty--error", "data-detail-state": kind, role: "alert" },
      el("h2", { text: title }),
      el("p", { text: message }),
      el(
        "p",
        { class: "adm-empty__actions" },
        retry ? el("button", { type: "button", class: "btn btn--sm", text: "Try again", onclick: () => start() }) : null,
        el("a", { class: "btn btn--sm btn--outline", href: REGISTRATIONS_LIST_PAGE, text: "Back to all registrations" })
      )
    )
  );
}

async function start() {
  root.replaceChildren(el("p", { class: "adm-muted", text: "Loading application…" }));
  try {
    await refreshWorkshops();
    await load();
  } catch (err) {
    // 401 (expired session) already redirected to the login page, which returns here afterwards.
    if (err.status === 401) return;
    if (err.status === 404 || err.code === "NOT_FOUND") {
      showState("not-found", "Application not found", "No application exists with this link. It may have been deleted under the data-retention policy.");
    } else if (err.status === 400 && err.code === "INVALID_ID") {
      showState("invalid", "Invalid application link", "This link does not contain a valid application id.");
    } else if (err.status === 403) {
      showState("forbidden", "Not authorised", "Your account is not allowed to view this application.");
    } else {
      showState("error", "Could not load application", err.message || "Please try again.", { retry: true });
    }
  }
}

async function init() {
  // Requires an active admin session (redirects to login otherwise).
  await initAdminPage();
  if (!id) {
    if (parsed.reason === "invalid") showState("invalid", "Invalid application link", "This link does not contain a valid application id.");
    else showState("missing", "No application selected", "Open an application from the registrations list.");
    return;
  }
  // Show the canonical address (also what a refresh or bookmark will use).
  const canonical = registrationDetailPath(id);
  if (location.pathname + location.search !== canonical) history.replaceState(null, "", canonical + location.hash);
  await start();
}

init().catch(() => {});

/**
 * Administrator endpoints. Every handler starts with requireAdmin(), which
 * verifies the Supabase session AND the admin role/permission server-side.
 */
import { allowMethods, handle, HttpError, json, queryParams, readJson, requireUuid, rpc } from "../lib/http.mjs";
import { requireAdmin } from "../lib/auth.mjs";
import { STATUSES, DESIGNATIONS, validateRegistrationPatch, cleanText, normalizeEmail } from "../lib/validation.mjs";
import { decryptField, encryptField, lookupHash } from "../lib/crypto.mjs";
import { encryptionKeys, hmacKey } from "../lib/env.mjs";
import { deliverEmail, adminRecipients } from "../lib/email.mjs";
import { toCsv } from "../lib/csv.mjs";
import { readinessReport, emailSetupState } from "../lib/readiness.mjs";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SORTS = ["submitted_desc", "submitted_asc", "name_asc", "reference_asc"];

export function parseFilters(params) {
  const f = {};
  const search = cleanText(params.get("search") || "").slice(0, 100);
  if (search) f.search = search;
  const status = (params.get("status") || "").toUpperCase();
  if (status) {
    if (!STATUSES.includes(status)) throw new HttpError(400, "INVALID_FILTER", "Invalid status filter.");
    f.status = status;
  }
  const workshop = params.get("workshop_id");
  if (workshop) f.workshop_id = requireUuid(workshop, "workshop");
  const designation = (params.get("designation") || "").toUpperCase();
  if (designation) {
    if (!DESIGNATIONS.some((d) => d.value === designation)) throw new HttpError(400, "INVALID_FILTER", "Invalid designation filter.");
    f.designation = designation;
  }
  const institution = cleanText(params.get("institution") || "").slice(0, 100);
  if (institution) f.institution = institution;
  for (const k of ["date_from", "date_to"]) {
    const v = params.get(k);
    if (v) {
      if (!DATE_RE.test(v) || Number.isNaN(Date.parse(v))) throw new HttpError(400, "INVALID_FILTER", "Invalid date filter.");
      f[k] = v;
    }
  }
  const page = Number.parseInt(params.get("page") || "1", 10);
  const size = Number.parseInt(params.get("page_size") || "25", 10);
  f.page = Number.isFinite(page) && page > 0 ? page : 1;
  f.page_size = Number.isFinite(size) ? Math.min(Math.max(size, 1), 100) : 25;
  const sort = params.get("sort");
  if (sort && SORTS.includes(sort)) f.sort = sort;
  return f;
}

function stripSensitive(registration) {
  const { encrypted_cnic, encrypted_pmdc_number, cnic_lookup_hash, pmdc_lookup_hash, ...rest } = registration || {};
  return rest;
}

function text(value, { max, min = 0, multiline = false, name }) {
  const s = cleanText(value, { multiline });
  if (s.length < min || s.length > max) {
    throw new HttpError(422, "VALIDATION_FAILED", `${name} must be ${min ? `${min}–` : "up to "}${max} characters.`);
  }
  return s;
}

// ---------------------------------------------------------------------------
// Session / dashboard / lists
// ---------------------------------------------------------------------------
export const adminMe = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  const admin = await requireAdmin(req, deps);
  return json({
    ok: true,
    admin: { id: admin.id, full_name: admin.full_name, email: admin.email, role: admin.role },
    // "resend" | "mock" | "disabled": shown as a banner so admins know whether emails are really sent.
    email_mode: deps.mailer?.mode || "disabled",
    email_setup: emailSetupState(deps.env, deps.mailer?.mode || "disabled"),
  });
});

export const adminDashboard = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  const admin = await requireAdmin(req, deps, "registrations.read");
  const stats = await rpc(deps, "admin_dashboard_stats", { p_admin_id: admin.id });
  return json({ ok: true, stats });
});

export const adminListRegistrations = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  const admin = await requireAdmin(req, deps, "registrations.read");
  const filters = parseFilters(queryParams(req));
  const result = await rpc(deps, "admin_list_registrations", { p_admin_id: admin.id, p_filters: filters });
  return json({ ok: true, ...result });
});

export const adminActivity = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  const admin = await requireAdmin(req, deps, "activity.read");
  const items = await rpc(deps, "admin_recent_activity", { p_admin_id: admin.id, p_limit: 100 });
  return json({ ok: true, items });
});

// ---------------------------------------------------------------------------
// Registration details (sensitive data only on explicit, logged reveal)
// ---------------------------------------------------------------------------
export const getRegistrationDetails = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  const params = queryParams(req);
  const reveal = params.get("reveal") === "1";
  const admin = await requireAdmin(req, deps, reveal ? "registrations.reveal_sensitive" : "registrations.read");
  const id = requireUuid(params.get("id"));
  const details = await rpc(deps, "admin_get_registration", { p_admin_id: admin.id, p_registration_id: id });

  const reg = details.registration;
  let sensitive = { revealed: false };
  if (reveal) {
    // Each field is decrypted with its own key set; a failure names the field
    // (never the value or the key) so a misconfigured key is easy to find.
    const reveal1 = (field, payload, label) => {
      let keys;
      try {
        keys = encryptionKeys(deps.env, field).all;
      } catch {
        deps.log?.error?.("Encryption key misconfigured", { registration_id: id, field });
        throw new HttpError(500, "DECRYPTION_FAILED", `The ${label} could not be decrypted: the ${field.toUpperCase()} encryption key is not configured correctly.`);
      }
      try {
        return decryptField(payload, field, keys);
      } catch {
        deps.log?.error?.("Decryption failed", { registration_id: id, field });
        throw new HttpError(500, "DECRYPTION_FAILED", `The ${label} could not be decrypted. Check the ${field.toUpperCase()} encryption key (and its _PREVIOUS key during a rotation).`);
      }
    };
    sensitive = {
      revealed: true,
      id_document_type: reg.id_document_type,
      cnic: reveal1("cnic", reg.encrypted_cnic, "ID number"),
      pmdc_number: reveal1("pmdc", reg.encrypted_pmdc_number, "PMDC number"),
    };
    await rpc(deps, "log_admin_activity", {
      p_admin_id: admin.id,
      p_action: "registration.reveal_sensitive",
      p_entity_type: "registration",
      p_entity_id: id,
      p_details: {},
    });
  }

  return json({ ok: true, ...details, registration: stripSensitive(reg), sensitive });
});

// ---------------------------------------------------------------------------
// Edit participant details / internal remarks
// ---------------------------------------------------------------------------
export const adminUpdateRegistration = handle(async (req, deps) => {
  allowMethods(req, ["PATCH", "POST"]);
  const admin = await requireAdmin(req, deps, "registrations.edit");
  const body = await readJson(req);
  const id = requireUuid(body.id);
  const changes = body.changes && typeof body.changes === "object" ? body.changes : null;
  if (!changes || Object.keys(changes).length === 0) throw new HttpError(400, "NO_CHANGES", "No changes were provided.");
  if ("id_document_type" in changes && !("cnic" in changes)) {
    throw new HttpError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", {
      cnic: "Re-enter the ID number when changing the identity document type.",
    });
  }

  const [details, settings] = await Promise.all([
    rpc(deps, "admin_get_registration", { p_admin_id: admin.id, p_registration_id: id }),
    rpc(deps, "get_app_settings", {}),
  ]);
  const { valid, errors, data } = validateRegistrationPatch(changes, settings?.eligibility, details.registration);
  if (!valid) throw new HttpError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", errors);

  const rpcChanges = { ...data };
  if ("cnic" in data || "pmdc_number" in data) {
    const key = hmacKey(deps.env);
    if ("cnic" in data) {
      rpcChanges.encrypted_cnic = encryptField(data.cnic, "cnic", encryptionKeys(deps.env, "cnic").current);
      rpcChanges.cnic_lookup_hash = lookupHash(data.cnic, "cnic", key);
      delete rpcChanges.cnic;
    }
    if ("pmdc_number" in data) {
      rpcChanges.encrypted_pmdc_number = encryptField(data.pmdc_number, "pmdc", encryptionKeys(deps.env, "pmdc").current);
      rpcChanges.pmdc_lookup_hash = lookupHash(data.pmdc_number, "pmdc", key);
      delete rpcChanges.pmdc_number;
    }
  }

  const result = await rpc(deps, "admin_update_registration", {
    p_registration_id: id,
    p_admin_id: admin.id,
    p_changes: rpcChanges,
  });
  return json({ ok: true, ...result });
});

// ---------------------------------------------------------------------------
// Approval and status changes
// ---------------------------------------------------------------------------
export const adminApproveRegistration = handle(async (req, deps) => {
  allowMethods(req, ["POST"]);
  const admin = await requireAdmin(req, deps, "registrations.review");
  const body = await readJson(req);
  const id = requireUuid(body.id);
  const remarks = text(body.remarks || "", { max: 5000, multiline: true, name: "Remarks" });
  const result = await rpc(deps, "approve_registration", { p_registration_id: id, p_admin_id: admin.id, p_remarks: remarks || null });
  return json({ ok: true, ...result });
});

export function statusChangeHandler(newStatus) {
  return handle(async (req, deps) => {
    allowMethods(req, ["POST"]);
    const admin = await requireAdmin(req, deps, "registrations.review");
    const body = await readJson(req);
    const id = requireUuid(body.id);
    const remarks = text(body.remarks || "", { max: 5000, multiline: true, name: "Remarks" });
    const result = await rpc(deps, "change_registration_status", {
      p_registration_id: id,
      p_new_status: newStatus,
      p_admin_id: admin.id,
      p_remarks: remarks || null,
    });
    return json({ ok: true, ...result });
  });
}

export const adminRejectRegistration = statusChangeHandler("REJECTED");
export const adminWaitlistRegistration = statusChangeHandler("WAITLISTED");
export const adminCancelRegistration = statusChangeHandler("CANCELLED");
export const adminCompleteRegistration = statusChangeHandler("COMPLETED");
export const adminReopenRegistration = statusChangeHandler("PENDING");

// ---------------------------------------------------------------------------
// Payments (independent from approval)
// ---------------------------------------------------------------------------
export const adminUpdatePayment = handle(async (req, deps) => {
  allowMethods(req, ["POST", "PATCH"]);
  const admin = await requireAdmin(req, deps, "payments.manage");
  const body = await readJson(req);
  const id = requireUuid(body.registration_id, "registration");
  const data = {};
  if ("payment_status" in body) {
    if (!["PAID", "UNPAID"].includes(body.payment_status)) throw new HttpError(422, "VALIDATION_FAILED", "Payment status must be PAID or UNPAID.");
    data.payment_status = body.payment_status;
  }
  if ("amount" in body) {
    if (body.amount === null || body.amount === "") data.amount = null;
    else {
      const n = Number(body.amount);
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new HttpError(422, "VALIDATION_FAILED", "Enter a valid amount.");
      data.amount = Math.round(n * 100) / 100;
    }
  }
  if ("payment_reference" in body) data.payment_reference = text(body.payment_reference || "", { max: 200, name: "Payment reference" });
  if ("remarks" in body) data.remarks = text(body.remarks || "", { max: 2000, multiline: true, name: "Remarks" });
  if (Object.keys(data).length === 0) throw new HttpError(400, "NO_CHANGES", "No changes were provided.");
  const payment = await rpc(deps, "admin_upsert_payment", { p_admin_id: admin.id, p_registration_id: id, p_data: data });
  return json({ ok: true, payment });
});

// ---------------------------------------------------------------------------
// Emails: preview template, send / retry draft, compose custom, discard
// ---------------------------------------------------------------------------
const TEMPLATE_TYPES = ["ACKNOWLEDGEMENT", "CONFIRMATION", "REJECTION", "WAITLIST", "WAITLIST_PROMOTION", "CANCELLATION"];

export const adminEmailTemplate = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  await requireAdmin(req, deps, "emails.send");
  const params = queryParams(req);
  const id = requireUuid(params.get("registration_id"), "registration");
  const type = (params.get("type") || "").toUpperCase();
  if (!TEMPLATE_TYPES.includes(type)) throw new HttpError(400, "INVALID_TEMPLATE", "Unknown email template.");
  const rendered = await rpc(deps, "render_email_template", { p_email_type: type, p_registration_id: id, p_extra: {} });
  return json({ ok: true, ...rendered });
});

export const adminSendEmail = handle(async (req, deps) => {
  allowMethods(req, ["POST"]);
  const admin = await requireAdmin(req, deps, "emails.send");
  const body = await readJson(req);
  const action = body.action || "send";

  if (action === "discard") {
    const emailId = requireUuid(body.email_log_id, "email");
    const email = await rpc(deps, "discard_email_draft", { p_admin_id: admin.id, p_email_id: emailId });
    return json({ ok: true, email });
  }

  const subject = "subject" in body ? text(body.subject, { min: 1, max: 300, name: "Subject" }) : null;
  const bodyText = "body_text" in body ? text(body.body_text, { min: 1, max: 20000, multiline: true, name: "Message" }) : null;
  const additional = "additional_instructions" in body
    ? text(body.additional_instructions || "", { max: 5000, multiline: true, name: "Additional instructions" })
    : null;

  let emailId;
  if (action === "send") {
    emailId = requireUuid(body.email_log_id, "email");
  } else if (action === "compose") {
    const registrationId = requireUuid(body.registration_id, "registration");
    const requestId = requireUuid(body.client_request_id, "request id");
    const type = (body.email_type || "CUSTOM").toUpperCase();
    if (type !== "CUSTOM" && !TEMPLATE_TYPES.includes(type)) throw new HttpError(400, "INVALID_TEMPLATE", "Unknown email type.");
    if (!subject || !bodyText) throw new HttpError(422, "VALIDATION_FAILED", "Subject and message are required.");
    // Recipient is ALWAYS the participant's email on file (no open relay).
    const details = await rpc(deps, "admin_get_registration", { p_admin_id: admin.id, p_registration_id: registrationId });
    const recipient = normalizeEmail(details.registration.email);
    if (!recipient) throw new HttpError(422, "VALIDATION_FAILED", "The participant's email address is invalid.");
    const row = await rpc(deps, "create_email_log", {
      p_data: {
        registration_id: registrationId,
        recipient,
        email_type: type,
        subject,
        body_text: bodyText,
        additional_instructions: additional || "",
        delivery_status: "draft",
        idempotency_key: `${type}:${registrationId}:req:${requestId}`,
        created_by: admin.id,
      },
    });
    if (row.already_exists && row.delivery_status === "sent") {
      return json({ ok: true, email: row, delivered: true, duplicate_request: true });
    }
    emailId = row.id;
  } else {
    throw new HttpError(400, "INVALID_ACTION", "Unknown action.");
  }

  const email = await deliverEmail(deps, emailId, {
    subject,
    body_text: bodyText,
    additional_instructions: additional,
  });
  await rpc(deps, "log_admin_activity", {
    p_admin_id: admin.id,
    p_action: email.delivery_status === "sent" ? "email.sent" : "email.failed",
    p_entity_type: "email",
    p_entity_id: email.id,
    p_details: { email_type: email.email_type },
  });
  const delivered = email.delivery_status === "sent";
  return json({
    ok: true,
    delivered,
    email,
    message: delivered
      ? "Email sent."
      : "The email could not be delivered right now. It has been kept in the outbox; you can retry it. The registration status is unchanged.",
  });
});

// ---------------------------------------------------------------------------
// Workshops
// ---------------------------------------------------------------------------
export const adminListWorkshops = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  const admin = await requireAdmin(req, deps, "registrations.read");
  const workshops = await rpc(deps, "admin_list_workshops", { p_admin_id: admin.id });
  return json({ ok: true, workshops });
});

function intField(value, name, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(422, "VALIDATION_FAILED", `${name} must be a whole number between ${min} and ${max}.`);
  return n;
}

export const adminUpdateWorkshop = handle(async (req, deps) => {
  allowMethods(req, ["POST", "PATCH"]);
  const admin = await requireAdmin(req, deps, "workshops.manage");
  const body = await readJson(req);
  const isCreate = req.method === "POST" && !body.id;
  const data = {};
  if ("name" in body || isCreate) data.name = text(body.name, { min: 1, max: 200, name: "Name" });
  if ("description" in body) data.description = text(body.description || "", { max: 2000, multiline: true, name: "Description" });
  if ("capacity" in body || isCreate) data.capacity = intField(body.capacity, "Capacity", 0, 10000);
  if ("limited_seats_threshold" in body) data.limited_seats_threshold = intField(body.limited_seats_threshold, "Limited-seats threshold", 0, 10000);
  if ("sort_order" in body) data.sort_order = intField(body.sort_order, "Sort order", -100000, 100000);
  for (const flag of ["enabled", "registration_open"]) {
    if (flag in body) {
      if (typeof body[flag] !== "boolean") throw new HttpError(422, "VALIDATION_FAILED", `${flag} must be true or false.`);
      data[flag] = body[flag];
    }
  }
  if (isCreate) {
    const slug = cleanText(body.slug || data.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
    if (!slug) throw new HttpError(422, "VALIDATION_FAILED", "A valid slug is required.");
    data.slug = slug;
  }
  if (Object.keys(data).length === 0) throw new HttpError(400, "NO_CHANGES", "No changes were provided.");
  const workshop = await rpc(deps, "admin_upsert_workshop", {
    p_admin_id: admin.id,
    p_workshop_id: isCreate ? null : requireUuid(body.id, "workshop"),
    p_data: data,
  });
  return json({ ok: true, workshop }, isCreate ? 201 : 200);
});

// ---------------------------------------------------------------------------
// Reports / exports (NO CNIC or PMDC numbers)
// ---------------------------------------------------------------------------
export const EXPORT_COLUMNS = [
  { key: "registration_number", label: "Registration Number" },
  { key: "application_reference", label: "Application Reference" },
  { key: "full_name", label: "Participant Name" },
  { key: "institution", label: "Institution" },
  { key: "designation", label: "Designation" },
  { key: "training_year", label: "Year of Training" },
  { key: "workshop_name", label: "Workshop" },
  { key: "mobile_number", label: "Mobile Number" },
  { key: "email", label: "Email" },
  { key: "status", label: "Status" },
  { key: "payment_status", label: "Fee Status" },
  { key: "submitted_at", label: "Submitted At (UTC)" },
];

export const adminExportRegistrations = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  const admin = await requireAdmin(req, deps, "registrations.export");
  const params = queryParams(req);
  const filters = parseFilters(params);
  delete filters.page;
  delete filters.page_size;
  const rows = await rpc(deps, "admin_export_registrations", { p_admin_id: admin.id, p_filters: filters });
  if (params.get("format") === "json") return json({ ok: true, rows });
  const csv = toCsv(EXPORT_COLUMNS, rows);
  const date = deps.now().toISOString().slice(0, 10);
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="ophthalmic-wet-lab-registrations-${date}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

// ---------------------------------------------------------------------------
// Settings & templates
// ---------------------------------------------------------------------------
function validateSetting(key, value) {
  const bad = (msg) => new HttpError(422, "VALIDATION_FAILED", msg);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("Setting value must be an object.");
  switch (key) {
    case "reference_format": {
      const re = /^[A-Z]{2,8}$/;
      if (!re.test(value.application_prefix || "") || !re.test(value.registration_prefix || "")) throw bad("Prefixes must be 2–8 capital letters.");
      if (value.application_prefix === value.registration_prefix) throw bad("Application and registration prefixes must differ.");
      const padding = Number(value.padding);
      if (!Number.isInteger(padding) || padding < 3 || padding > 8) throw bad("Padding must be between 3 and 8 digits.");
      return { application_prefix: value.application_prefix, registration_prefix: value.registration_prefix, padding };
    }
    case "eligibility": {
      const pattern = String(value.pmdc_pattern || "");
      if (!pattern || pattern.length > 200) throw bad("PMDC pattern is required (max 200 characters).");
      try {
        new RegExp(pattern);
      } catch {
        throw bad("PMDC pattern is not a valid regular expression.");
      }
      const allowed = Array.isArray(value.allowed_designations) ? value.allowed_designations : [];
      if (!allowed.length || allowed.some((d) => !DESIGNATIONS.some((x) => x.value === d))) throw bad("Select at least one valid designation.");
      return {
        accept_foreign_id: Boolean(value.accept_foreign_id),
        pmdc_pattern: pattern,
        pmdc_hint: cleanText(value.pmdc_hint || "").slice(0, 200),
        allowed_designations: allowed,
      };
    }
    case "registration_policy":
      return { one_active_application_per_person: Boolean(value.one_active_application_per_person) };
    case "notifications": {
      const emails = Array.isArray(value.admin_emails) ? value.admin_emails.map((e) => normalizeEmail(e)) : [];
      if (emails.some((e) => !e) || emails.length > 10) throw bad("Enter up to 10 valid email addresses.");
      return { admin_emails: emails };
    }
    case "retention": {
      const r = Number(value.registration_days);
      const a = Number(value.activity_log_days);
      if (!Number.isInteger(r) || r < 30 || r > 3650 || !Number.isInteger(a) || a < 30 || a > 3650) {
        throw bad("Retention periods must be between 30 and 3650 days.");
      }
      return { registration_days: r, activity_log_days: a };
    }
    default:
      throw new HttpError(400, "INVALID_SETTING", "Unknown setting.");
  }
}

export const adminSettings = handle(async (req, deps) => {
  allowMethods(req, ["GET", "PATCH"]);
  const admin = await requireAdmin(req, deps, req.method === "GET" ? "registrations.read" : "settings.manage");
  if (req.method === "GET") {
    const [settings, templates] = await Promise.all([
      rpc(deps, "get_app_settings", {}),
      rpc(deps, "admin_list_email_templates", { p_admin_id: admin.id }),
    ]);
    const recipients = adminRecipients(settings, deps.env).split(/,\s*/).filter(Boolean);
    const system_status = readinessReport(deps.env, deps.mailer?.mode || "disabled", { notificationRecipients: recipients });
    return json({ ok: true, settings, templates, env_admin_notification_emails: deps.env.adminNotificationEmails, system_status });
  }
  const body = await readJson(req);
  if (body.template) {
    const t = body.template;
    const type = String(t.email_type || "").toUpperCase();
    const subject = text(t.subject, { min: 1, max: 300, name: "Subject" });
    const content = text(t.body, { min: 1, max: 20000, multiline: true, name: "Body" });
    const template = await rpc(deps, "admin_update_email_template", {
      p_admin_id: admin.id,
      p_email_type: type,
      p_subject: subject,
      p_body: content,
    });
    return json({ ok: true, template });
  }
  const key = String(body.key || "");
  const value = validateSetting(key, body.value);
  const settings = await rpc(deps, "admin_update_setting", { p_admin_id: admin.id, p_key: key, p_value: value });
  return json({ ok: true, settings });
});

/**
 * Registration field definitions and validation.
 *
 * PURE module (no Node APIs): imported by the Netlify Functions (authoritative
 * server-side validation) AND by the browser form (instant feedback). The
 * server never trusts the browser's result.
 */

export const DESIGNATIONS = [
  { value: "RESIDENT", label: "Resident" },
  { value: "POSTGRADUATE_TRAINEE", label: "Postgraduate Trainee" },
  { value: "CONSULTANT", label: "Consultant" },
  { value: "OTHER", label: "Other" },
];

export const TRAINING_YEARS = ["Year 1", "Year 2", "Year 3", "Year 4", "Year 5", "Training completed", "N/A"];

export const PHACO_LEVELS = [
  { value: "NONE", label: "None" },
  { value: "OBSERVED", label: "Observed only" },
  { value: "SUPERVISED", label: "Performed under supervision" },
  { value: "INDEPENDENT", label: "Performed independently" },
  { value: "NOT_APPLICABLE", label: "N/A (not applicable to my selected workshop)" },
];

export const STATUSES = ["PENDING", "APPROVED", "REJECTED", "WAITLISTED", "CANCELLED", "COMPLETED"];

export const ID_DOCUMENT_TYPES = ["CNIC", "FOREIGN_ID"];

/** Defaults; the department can override them in Admin → Settings (eligibility). */
export const DEFAULT_ELIGIBILITY = {
  accept_foreign_id: false,
  pmdc_pattern: "^[A-Z0-9][A-Z0-9/-]{2,19}$",
  pmdc_hint: "Enter your PMDC registration number exactly as issued, e.g. 12345-P",
  allowed_designations: DESIGNATIONS.map((d) => d.value),
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_RE = /^[\p{L}][\p{L}\p{M} .'’-]*$/u;
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** Remove control characters, trim, and collapse runs of spaces. */
export function cleanText(value, { multiline = false } = {}) {
  if (value === null || value === undefined) return "";
  let s = String(value).normalize("NFC");
  s = multiline
    ? s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    : s.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ");
  return s.trim();
}

export function mergeEligibility(eligibility) {
  return { ...DEFAULT_ELIGIBILITY, ...(eligibility && typeof eligibility === "object" ? eligibility : {}) };
}

/** Pakistani CNIC: 13 digits, canonical form 12345-1234567-1. */
export function normalizeCnic(value) {
  const raw = cleanText(value);
  if (!/^\d{5}-?\d{7}-?\d$/.test(raw)) return null;
  const d = raw.replace(/-/g, "");
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

/** Foreign passport / national ID: 5–20 letters, digits or hyphens. */
export function normalizeForeignId(value) {
  const v = cleanText(value).toUpperCase().replace(/\s+/g, "");
  return /^[A-Z0-9][A-Z0-9-]{4,19}$/.test(v) ? v : null;
}

export function normalizePmdc(value, eligibility = DEFAULT_ELIGIBILITY) {
  const v = cleanText(value).toUpperCase().replace(/\s+/g, "");
  if (!v || !/\d/.test(v)) return null;
  let re;
  try {
    re = new RegExp(mergeEligibility(eligibility).pmdc_pattern);
  } catch {
    re = new RegExp(DEFAULT_ELIGIBILITY.pmdc_pattern);
  }
  return re.test(v) ? v : null;
}

/** Mobile / WhatsApp: 10–15 digits, optional leading +. "00" prefix → "+". */
export function normalizeMobile(value) {
  let v = cleanText(value).replace(/[\s().-]/g, "");
  if (v.startsWith("00")) v = `+${v.slice(2)}`;
  return /^\+?\d{10,15}$/.test(v) ? v : null;
}

export function normalizeEmail(value) {
  const v = cleanText(value);
  if (v.length > 254 || !EMAIL_RE.test(v)) return null;
  const [local, domain] = v.split("@");
  if (local.length > 64) return null;
  return `${local}@${domain.toLowerCase()}`;
}

function validName(value, min = 2, max = 120) {
  const v = cleanText(value);
  return v.length >= min && v.length <= max && NAME_RE.test(v) ? v : null;
}

/**
 * Field validators. Each returns { value } or { error }.
 * `ctx` carries eligibility and other fields (for cross-field rules).
 */
const FIELD_RULES = {
  full_name(v) {
    const n = validName(v);
    return n ? { value: n } : { error: "Enter your full name (letters only, 2–120 characters)." };
  },
  father_name(v) {
    const n = validName(v);
    return n ? { value: n } : { error: "Enter your father's name (letters only, 2–120 characters)." };
  },
  id_document_type(v, ctx) {
    const t = cleanText(v || "CNIC").toUpperCase();
    if (!ID_DOCUMENT_TYPES.includes(t)) return { error: "Select a valid identity document type." };
    if (t === "FOREIGN_ID" && !ctx.eligibility.accept_foreign_id) {
      return { error: "A Pakistani CNIC is required for this registration." };
    }
    return { value: t };
  },
  cnic(v, ctx) {
    if (!cleanText(v)) return { error: "CNIC / National ID number is required." };
    const type = ctx.id_document_type || "CNIC";
    const n = type === "FOREIGN_ID" ? normalizeForeignId(v) : normalizeCnic(v);
    if (!n) {
      return {
        error:
          type === "FOREIGN_ID"
            ? "Enter a valid passport or national ID number (5–20 letters or digits)."
            : "Enter a valid 13-digit CNIC, e.g. 36302-1234567-1.",
      };
    }
    return { value: n };
  },
  pmdc_number(v, ctx) {
    if (!cleanText(v)) return { error: "PMDC registration number is required." };
    const n = normalizePmdc(v, ctx.eligibility);
    return n ? { value: n } : { error: `Enter a valid PMDC registration number. ${ctx.eligibility.pmdc_hint || ""}`.trim() };
  },
  designation(v, ctx) {
    const d = cleanText(v).toUpperCase();
    const allowed = ctx.eligibility.allowed_designations || DEFAULT_ELIGIBILITY.allowed_designations;
    if (!DESIGNATIONS.some((x) => x.value === d) || !allowed.includes(d)) return { error: "Select your designation." };
    return { value: d };
  },
  designation_other(v, ctx) {
    const s = cleanText(v);
    if (ctx.designation !== "OTHER") return { value: null };
    if (s.length < 2 || s.length > 100) return { error: "Please specify your designation (2–100 characters)." };
    return { value: s };
  },
  training_year(v) {
    const s = cleanText(v);
    return TRAINING_YEARS.includes(s) ? { value: s } : { error: "Select your year of residency / training (or N/A)." };
  },
  institution(v) {
    const s = cleanText(v);
    return s.length >= 2 && s.length <= 200 ? { value: s } : { error: "Enter your institution / hospital (2–200 characters)." };
  },
  mobile_number(v) {
    const n = normalizeMobile(v);
    return n ? { value: n } : { error: "Enter a valid mobile / WhatsApp number, e.g. 03001234567 or +923001234567." };
  },
  email(v) {
    const n = normalizeEmail(v);
    return n ? { value: n } : { error: "Enter a valid email address." };
  },
  workshop_id(v) {
    const s = cleanText(v);
    return UUID_RE.test(s) ? { value: s.toLowerCase() } : { error: "Select a workshop." };
  },
  phaco_experience(v) {
    const s = cleanText(v).toUpperCase();
    return PHACO_LEVELS.some((x) => x.value === s) ? { value: s } : { error: "Select your level of phacoemulsification experience." };
  },
  cases_performed(v) {
    const s = cleanText(v);
    if (s === "" || /^n\/?a$/i.test(s) || v === null) return { value: null };
    if (!/^\d{1,6}$/.test(s) || Number(s) > 100000) return { error: "Enter an approximate number of cases (0 or more), or N/A." };
    return { value: Number(s) };
  },
  learning_expectations(v) {
    const s = cleanText(v, { multiline: true });
    if (s.length < 3) return { error: "Tell us briefly what you hope to learn from this session." };
    if (s.length > 2000) return { error: "Please keep this under 2000 characters." };
    return { value: s };
  },
  declaration_accepted(v) {
    return v === true || v === "true" || v === "on" || v === "1"
      ? { value: true }
      : { error: "You must confirm the declaration to submit." };
  },
};

export const REGISTRATION_FIELDS = Object.keys(FIELD_RULES);

/** Fields belonging to each step of the public form (used by the browser). */
export const FORM_STEPS = [
  ["full_name", "father_name", "id_document_type", "cnic", "designation", "designation_other", "training_year",
    "institution", "pmdc_number", "mobile_number", "email"],
  ["workshop_id"],
  ["phaco_experience", "cases_performed", "learning_expectations"],
  ["declaration_accepted"],
];

function runRules(input, fields, eligibility) {
  const ctx = { eligibility: mergeEligibility(eligibility) };
  const data = {};
  const errors = {};
  // Order matters for cross-field rules.
  const ordered = REGISTRATION_FIELDS.filter((f) => fields.includes(f));
  for (const field of ordered) {
    const result = FIELD_RULES[field](input?.[field], { ...ctx, ...data });
    if (result.error) errors[field] = result.error;
    else data[field] = result.value;
  }
  return { valid: Object.keys(errors).length === 0, errors, data };
}

/** Validate a complete public registration. */
export function validateRegistration(input, eligibility) {
  return runRules(input || {}, REGISTRATION_FIELDS, eligibility);
}

/** Validate only the given fields (used per step in the browser). */
export function validateFields(input, fields, eligibility) {
  return runRules(input || {}, fields, eligibility);
}

/** Admin edits: validate only fields present in `changes`. */
export const EDITABLE_FIELDS = [
  "full_name", "father_name", "id_document_type", "cnic", "pmdc_number", "designation", "designation_other",
  "training_year", "institution", "mobile_number", "email", "workshop_id", "phaco_experience",
  "cases_performed", "learning_expectations",
];

export function validateRegistrationPatch(changes, eligibility, current = {}) {
  const input = { ...changes };
  const fields = Object.keys(input).filter((k) => EDITABLE_FIELDS.includes(k));
  const unknown = Object.keys(input).filter((k) => !EDITABLE_FIELDS.includes(k) && k !== "admin_remarks");
  // Cross-field context from the current record.
  if (fields.includes("designation") || fields.includes("designation_other")) {
    if (!fields.includes("designation")) { input.designation = current.designation; fields.push("designation"); }
    if (!fields.includes("designation_other")) { input.designation_other = current.designation_other; fields.push("designation_other"); }
  }
  if (fields.includes("cnic") && !fields.includes("id_document_type")) {
    input.id_document_type = current.id_document_type || "CNIC";
    fields.push("id_document_type");
  }
  // Administrators may record foreign IDs even when public intake is CNIC-only.
  const result = runRules(input, fields, { ...mergeEligibility(eligibility), accept_foreign_id: true });
  if ("admin_remarks" in input) {
    const r = cleanText(input.admin_remarks, { multiline: true });
    if (r.length > 5000) result.errors.admin_remarks = "Remarks must be under 5000 characters.";
    else result.data.admin_remarks = r;
  }
  for (const k of unknown) result.errors[k] = "This field cannot be edited.";
  result.valid = Object.keys(result.errors).length === 0;
  return result;
}

export function labelFor(list, value) {
  return list.find((x) => x.value === value)?.label ?? value;
}

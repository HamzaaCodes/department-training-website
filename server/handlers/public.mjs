/**
 * Public endpoints (no login): availability, submission, admin client config.
 */
import { allowMethods, handle, HttpError, json, readJson, rpc, runAfterResponse } from "../lib/http.mjs";
import { validateRegistration, mergeEligibility } from "../lib/validation.mjs";
import { encryptField, lookupHash, ipBucket } from "../lib/crypto.mjs";
import { encryptionKeys, hmacKey } from "../lib/env.mjs";
import { sendTemplatedEmail, adminRecipients } from "../lib/email.mjs";
import { registrationDetailUrl } from "../lib/admin-urls.mjs";

export const SUBMIT_RATE_LIMIT = { perHour: 5, perDay: 20 };

/** Identical response for new AND duplicate submissions (no enumeration). */
/**
 * The ONE response for every accepted-looking submission (new, duplicate,
 * honeypot), so it reveals nothing about who has applied. `email_notifications`
 * depends only on the server's email configuration, never on the applicant.
 */
export function submissionAccepted(deps) {
  return { ...SUBMISSION_ACCEPTED, email_notifications: deps.mailer?.mode === "resend" || deps.mailer?.mode === "mock" };
}

export const SUBMISSION_ACCEPTED = {
  ok: true,
  message:
    "Thank you. Your registration application has been submitted for review. An acknowledgement with your application reference will be sent to your email address. Submitting an application does not confirm a seat.",
};

/** GET: aggregate availability only. Never returns participant information. */
export const getWorkshopAvailability = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  const [workshops, settings] = await Promise.all([
    rpc(deps, "get_workshop_availability", { p_include_disabled: false }),
    rpc(deps, "get_public_settings", {}),
  ]);
  const eligibility = mergeEligibility(settings?.eligibility);
  return json(
    {
      ok: true,
      workshops: (workshops || []).map((w) => ({
        id: w.id,
        slug: w.slug,
        name: w.name,
        description: w.description,
        capacity: w.capacity,
        approved: w.approved,
        remaining: w.remaining,
        status: w.status,
      })),
      eligibility: {
        accept_foreign_id: Boolean(eligibility.accept_foreign_id),
        pmdc_pattern: eligibility.pmdc_pattern,
        pmdc_hint: eligibility.pmdc_hint,
        allowed_designations: eligibility.allowed_designations,
      },
      generated_at: deps.now().toISOString(),
    },
    200,
    { "Cache-Control": "public, max-age=10" }
  );
});

/** GET: values the admin pages need to talk to Supabase Auth (public by design). */
export const getAdminConfig = handle(async (req, deps) => {
  allowMethods(req, ["GET"]);
  return json({
    ok: true,
    supabaseUrl: deps.env.supabaseUrl,
    supabaseAnonKey: deps.env.supabaseAnonKey,
    // Password-reset emails are sent by Supabase Auth itself (not by EMAIL_MODE),
    // so the "Forgot password" option is hidden while emails are mocked.
    // Supabase Auth sends reset emails itself: only offer it once real email is
    // set up (never while mocked, and not while email setup is pending).
    passwordResetEnabled: deps.mailer?.mode === "resend",
    passwordResetUnavailableReason: deps.mailer?.mode === "resend" ? null : deps.mailer?.mode === "mock" ? "mock" : "email_pending",
  });
});

/** POST: public registration submission. */
export const submitRegistration = handle(async (req, deps, context) => {
  allowMethods(req, ["POST"]);
  const body = await readJson(req, 32 * 1024);

  // Abuse prevention: pseudonymous IP bucket (raw IP never stored).
  const key = hmacKey(deps.env);
  const bucket = ipBucket(context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown", key);
  const [hourOk, dayOk] = await Promise.all([
    rpc(deps, "check_rate_limit", { p_bucket: `submit:h:${bucket}`, p_limit: SUBMIT_RATE_LIMIT.perHour, p_window_seconds: 3600 }),
    rpc(deps, "check_rate_limit", { p_bucket: `submit:d:${bucket}`, p_limit: SUBMIT_RATE_LIMIT.perDay, p_window_seconds: 86400 }),
  ]);
  if (!hourOk || !dayOk) {
    throw new HttpError(429, "RATE_LIMITED", "Too many submissions from your network. Please try again later.");
  }

  // Honeypot: bots fill hidden fields. Pretend success, store nothing.
  if (typeof body.website === "string" && body.website.trim() !== "") {
    return json(submissionAccepted(deps), 201);
  }

  const settings = (await rpc(deps, "get_app_settings", {})) || {};
  const { valid, errors, data } = validateRegistration(body, settings.eligibility);
  if (!valid) {
    throw new HttpError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", errors);
  }

  // Separate keys per field (CNIC_ENCRYPTION_KEY / PMDC_ENCRYPTION_KEY).
  const cnicKey = encryptionKeys(deps.env, "cnic").current;
  const pmdcKey = encryptionKeys(deps.env, "pmdc").current;
  const payload = {
    workshop_id: data.workshop_id,
    full_name: data.full_name,
    father_name: data.father_name,
    id_document_type: data.id_document_type,
    encrypted_cnic: encryptField(data.cnic, "cnic", cnicKey),
    cnic_lookup_hash: lookupHash(data.cnic, "cnic", key),
    encrypted_pmdc_number: encryptField(data.pmdc_number, "pmdc", pmdcKey),
    pmdc_lookup_hash: lookupHash(data.pmdc_number, "pmdc", key),
    designation: data.designation,
    designation_other: data.designation_other,
    training_year: data.training_year,
    institution: data.institution,
    mobile_number: data.mobile_number,
    email: data.email,
    phaco_experience: data.phaco_experience,
    cases_performed: data.cases_performed,
    learning_expectations: data.learning_expectations,
    declaration_accepted: data.declaration_accepted,
  };

  const result = await rpc(deps, "submit_registration", { p_data: payload });

  if (result.status === "created") {
    const id = result.registration_id;
    const dashboardLink = registrationDetailUrl(deps.env.appBaseUrl, id);
    const recipients = adminRecipients(settings, deps.env);
    if (!recipients) deps.log?.warn?.("Admin notification not sent: no recipients configured (ADMIN_NOTIFICATION_EMAIL or Admin → Settings)", { registration_id: id });
    const emails = Promise.all([
      sendTemplatedEmail(deps, { type: "ACKNOWLEDGEMENT", registrationId: id, idempotencyKey: `ACKNOWLEDGEMENT:${id}` }),
      recipients
        ? sendTemplatedEmail(deps, {
            type: "ADMIN_NOTIFICATION",
            registrationId: id,
            recipient: recipients,
            extra: { dashboard_link: dashboardLink || "(set APP_BASE_URL to include a link)" },
            idempotencyKey: `ADMIN_NOTIFICATION:${id}`,
          })
        : null,
    ]);
    await runAfterResponse(context, emails);
    deps.log?.info?.("Registration submitted", { registration_id: id });
  } else if (result.status === "duplicate" && result.existing_registration_id) {
    // Tell the person ON FILE (not the submitter) that a duplicate was received.
    const existingId = result.existing_registration_id;
    const day = deps.now().toISOString().slice(0, 10);
    await runAfterResponse(
      context,
      sendTemplatedEmail(deps, {
        type: "DUPLICATE_NOTICE",
        registrationId: existingId,
        idempotencyKey: `DUPLICATE_NOTICE:${existingId}:${day}`,
      })
    );
    deps.log?.info?.("Duplicate submission suppressed", { existing_registration_id: existingId });
  }

  return json(submissionAccepted(deps), 201);
});

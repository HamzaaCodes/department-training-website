/**
 * Email: rendering, delivery through Resend, and the outbox workflow.
 *
 * Sending is always:  claim (DB row → 'sending', guarded)  →  Resend  →
 * complete ('sent' or 'failed'). A failure never touches the registration or
 * its seat; the row stays in the outbox and can be retried.
 *
 * CNIC / PMDC numbers are never available to templates.
 */
import { rpc } from "./http.mjs";
import { senderAddress } from "./env.mjs";
import { sha256Hex } from "./crypto.mjs";
import { composeText } from "./email-text.mjs";

export { composeText };

const RESEND_ENDPOINT = "https://api.resend.com/emails";

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function linkify(escaped) {
  return escaped.replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#970024">$1</a>');
}

/** Plain text → simple, branded, email-client-safe HTML. All content escaped. */
export function renderEmailHtml(text, { heading = "Ophthalmic Wet Lab" } = {}) {
  const paragraphs = String(text || "")
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${linkify(escapeHtml(p)).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:#f7f7f7;font-family:Arial,Helvetica,sans-serif;color:#1f1c1e">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f7f7;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e3dfe0">
<tr><td style="background:#78001d;color:#ffffff;padding:18px 24px;font-size:18px;font-weight:bold">${escapeHtml(heading)}<div style="font-size:12px;font-weight:normal;opacity:.85;margin-top:4px">Department of Ophthalmology · Nishtar Hospital, Multan</div></td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.6">
${paragraphs}
</td></tr>
<tr><td style="padding:14px 24px;background:#f7f7f7;color:#6b6467;font-size:12px">This is an automated message from the Ophthalmic Wet Lab registration system.</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

/** Real Resend client using fetch (no SDK needed). */
export function createResendMailer(env, fetchImpl = globalThis.fetch) {
  return {
    async send({ to, subject, html, text, idempotencyKey }) {
      if (!env.resendApiKey) throw new Error("Email is not configured (RESEND_API_KEY missing)");
      const from = senderAddress(env);
      if (!from) throw new Error("Email is not configured (EMAIL_FROM missing)");
      const payload = { from, to, subject, html, text };
      if (env.emailReplyTo) payload.reply_to = env.emailReplyTo;
      const res = await fetchImpl(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.resendApiKey}`,
          "Content-Type": "application/json",
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      let body = {};
      try {
        body = await res.json();
      } catch {
        body = {};
      }
      if (!res.ok) {
        const reason = body?.message || body?.name || res.statusText || "request failed";
        throw new Error(`Resend error ${res.status}: ${String(reason).slice(0, 300)}`);
      }
      return { id: body.id || null };
    },
  };
}

export function splitRecipients(recipient) {
  return String(recipient || "")
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Deliver an existing email_logs row (draft / queued / failed).
 * `overrides` (subject, body_text, additional_instructions, recipient) are
 * saved on the row when it is claimed. Returns the final row.
 */
export async function deliverEmail(deps, emailLogId, overrides = {}) {
  const claimed = await rpc(deps, "claim_email_for_sending", {
    p_email_id: emailLogId,
    p_subject: overrides.subject ?? null,
    p_body_text: overrides.body_text ?? null,
    p_additional_instructions: overrides.additional_instructions ?? null,
    p_recipient: overrides.recipient ?? null,
  });

  const text = composeText(claimed.body_text, claimed.additional_instructions);
  const html = renderEmailHtml(text);
  // Same content ⇒ same key ⇒ Resend will not deliver it twice.
  const idempotencyKey = `${claimed.id}-${sha256Hex(`${claimed.recipient}|${claimed.subject}|${text}`).slice(0, 24)}`;

  try {
    const result = await deps.mailer.send({
      to: splitRecipients(claimed.recipient),
      subject: claimed.subject,
      html,
      text,
      idempotencyKey,
      // Labels for the local mock outbox; not sent to Resend.
      meta: { email_log_id: claimed.id, email_type: claimed.email_type },
    });
    return await rpc(deps, "complete_email_send", {
      p_email_id: claimed.id,
      p_success: true,
      p_provider_message_id: result?.id ?? null,
      p_error: null,
    });
  } catch (err) {
    deps.log?.warn?.("Email delivery failed", { email_log_id: claimed.id, type: claimed.email_type });
    return await rpc(deps, "complete_email_send", {
      p_email_id: claimed.id,
      p_success: false,
      p_provider_message_id: null,
      p_error: String(err?.message || err),
    });
  }
}

function requireRecipient(recipient) {
  if (!splitRecipients(recipient).length) throw new Error("ADMIN_NOTIFICATION requires explicit recipients");
  return recipient;
}

/** Create (idempotently) and send a system email built from a template. */
export async function sendTemplatedEmail(deps, { type, registrationId, recipient, extra = {}, idempotencyKey }) {
  const rendered = await rpc(deps, "render_email_template", {
    p_email_type: type,
    p_registration_id: registrationId,
    p_extra: extra,
  });
  const row = await rpc(deps, "create_email_log", {
    p_data: {
      registration_id: registrationId,
      // Admin notifications must have explicit recipients: the template's
      // default recipient is the PARTICIPANT, who must never receive them.
      recipient: type === "ADMIN_NOTIFICATION" ? requireRecipient(recipient) : recipient || rendered.recipient,
      email_type: type,
      subject: rendered.subject,
      body_text: rendered.body_text,
      delivery_status: "queued",
      idempotency_key: idempotencyKey,
    },
  });
  if (row.already_exists && row.delivery_status === "sent") return row;
  try {
    return await deliverEmail(deps, row.id);
  } catch (err) {
    // e.g. already being sent by a concurrent request: not an error here.
    deps.log?.warn?.("Email not sent", { email_log_id: row.id, code: err?.code });
    return row;
  }
}

/** Administrator recipients: Settings override, else ADMIN_NOTIFICATION_EMAIL. */
export function adminRecipients(settings, env) {
  const fromSettings = Array.isArray(settings?.notifications?.admin_emails)
    ? settings.notifications.admin_emails.filter((e) => typeof e === "string" && e.includes("@"))
    : [];
  return (fromSettings.length ? fromSettings : env.adminNotificationEmails).join(", ");
}

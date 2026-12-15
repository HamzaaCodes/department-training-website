/**
 * HTTP helpers shared by every Netlify Function: JSON responses, safe body
 * parsing, method guards, and mapping of database error codes to responses.
 */

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const BASE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extraHeaders } });
}

export function errorResponse(err) {
  if (err instanceof HttpError) {
    return json({ ok: false, error: { code: err.code, message: err.message, ...(err.details ? { fields: err.details } : {}) } }, err.status);
  }
  return json({ ok: false, error: { code: "SERVER_ERROR", message: "Something went wrong. Please try again." } }, 500);
}

export function allowMethods(req, methods) {
  if (!methods.includes(req.method)) {
    throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  }
}

const MAX_BODY_BYTES = 64 * 1024;

export async function readJson(req, maxBytes = MAX_BODY_BYTES) {
  const type = req.headers.get("content-type") || "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Expected application/json");
  }
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request is too large");
  try {
    const value = JSON.parse(text || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    return value;
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Request body must be a JSON object");
  }
}

/** Stable database error codes raised by the SQL functions. */
const DB_ERRORS = {
  FORBIDDEN: [403, "You are not authorised to perform this action."],
  NOT_FOUND: [404, "The requested record was not found."],
  CAPACITY_FULL: [409, "This workshop has no remaining seats. The application can be placed on the waitlist instead."],
  WORKSHOP_DISABLED: [409, "This workshop is disabled. Enable it before approving applications."],
  WORKSHOP_NOT_FOUND: [409, "The selected workshop is not available."],
  WORKSHOP_CLOSED: [409, "Registration for the selected workshop is closed."],
  WORKSHOP_FULL: [409, "The selected workshop is full. Please choose another workshop."],
  INVALID_STATUS_TRANSITION: [409, "This action is not allowed for the application's current status."],
  CONCURRENT_MODIFICATION: [409, "The record changed while you were working. Please reload and try again."],
  DUPLICATE_ACTIVE: [409, "Another active application already exists for this participant and workshop."],
  CAPACITY_BELOW_APPROVED: [409, "Capacity cannot be lower than the number of approved participants."],
  EMAIL_ALREADY_SENT: [409, "This email has already been sent."],
  EMAIL_SEND_IN_PROGRESS: [409, "This email is already being sent. Please wait a moment and refresh."],
  EMAIL_CANCELLED: [409, "This email draft was discarded."],
  EMAIL_NOT_DISCARDABLE: [409, "Only unsent emails can be discarded."],
  EMAIL_NOT_SENDING: [409, "Email state changed unexpectedly."],
  TEMPLATE_NOT_FOUND: [404, "Email template not found."],
  INVALID_FIELD: [400, "One or more fields cannot be edited."],
  NO_CHANGES: [400, "No changes were provided."],
  INVALID_SETTING: [400, "Unknown setting."],
};

export function mapDbError(error) {
  const message = String(error?.message || "");
  const code = message.trim().split(/\s/)[0];
  if (DB_ERRORS[code]) {
    const [status, friendly] = DB_ERRORS[code];
    return new HttpError(status, code, friendly);
  }
  if (error?.code === "23505") return new HttpError(409, "CONFLICT", "A conflicting record already exists.");
  if (error?.code === "23514" || error?.code === "22P02" || error?.code === "22003") {
    return new HttpError(400, "INVALID_DATA", "The submitted data is invalid.");
  }
  return null;
}

/** Call an RPC and throw an HttpError on failure. */
export async function rpc(deps, name, args) {
  const { data, error } = await deps.db.rpc(name, args);
  if (error) {
    const mapped = mapDbError(error);
    if (mapped) throw mapped;
    deps.log?.error?.(`rpc ${name} failed`, { code: error.code, message: String(error.message).slice(0, 200) });
    throw new HttpError(500, "SERVER_ERROR", "Something went wrong. Please try again.");
  }
  return data;
}

/** Wrap a handler with uniform error handling. */
export function handle(fn) {
  return async (req, deps, context) => {
    try {
      return await fn(req, deps, context);
    } catch (err) {
      if (!(err instanceof HttpError)) {
        // Log only the message (never request bodies, tokens or personal data).
        deps?.log?.error?.("Unhandled error", { message: String(err?.message || err).slice(0, 300) });
      }
      return errorResponse(err);
    }
  };
}

export function queryParams(req) {
  return new URL(req.url).searchParams;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUuid(value, name = "id") {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new HttpError(400, "INVALID_ID", `A valid ${name} is required.`);
  }
  return value.toLowerCase();
}

/** Run a promise after the response when the platform supports it. */
export async function runAfterResponse(context, promise) {
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(promise.catch(() => {}));
    return;
  }
  await promise.catch(() => {});
}

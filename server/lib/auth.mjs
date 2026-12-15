/**
 * Administrator authentication & authorisation.
 *
 * Every privileged endpoint calls requireAdmin(), which:
 *   1. requires a Supabase access token (Authorization: Bearer ...),
 *   2. verifies it with Supabase Auth (signature, expiry, revocation),
 *   3. loads the admin profile and checks it is ACTIVE,
 *   4. checks the role grants the requested permission.
 * Hiding buttons in the UI is never relied upon.
 */
import { HttpError, rpc } from "./http.mjs";

/**
 * Role → permissions. Add future roles here (and to the admin_profiles.role
 * CHECK constraint), e.g. VIEWER: ["registrations.read", "registrations.export"].
 */
export const ROLE_PERMISSIONS = {
  ADMIN: [
    "registrations.read",
    "registrations.review",
    "registrations.edit",
    "registrations.reveal_sensitive",
    "registrations.export",
    "emails.send",
    "payments.manage",
    "workshops.manage",
    "settings.manage",
    "activity.read",
  ],
};

export function hasPermission(role, permission) {
  return (ROLE_PERMISSIONS[role] || []).includes(permission);
}

export function bearerToken(req) {
  const header = req.headers.get("authorization") || "";
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,4096})$/.exec(header.trim());
  return match ? match[1] : null;
}

export async function requireAdmin(req, deps, permission) {
  const token = bearerToken(req);
  if (!token) throw new HttpError(401, "UNAUTHENTICATED", "Please sign in.");

  let user;
  try {
    user = await deps.auth.getUser(token);
  } catch {
    user = null;
  }
  if (!user?.id) throw new HttpError(401, "UNAUTHENTICATED", "Your session has expired. Please sign in again.");

  const profile = await rpc(deps, "get_admin_profile", { p_auth_user_id: user.id });
  if (!profile || !profile.active) {
    throw new HttpError(403, "FORBIDDEN", "This account is not authorised to use the admin dashboard.");
  }
  if (permission && !hasPermission(profile.role, permission)) {
    throw new HttpError(403, "FORBIDDEN", "You do not have permission to perform this action.");
  }
  return profile;
}

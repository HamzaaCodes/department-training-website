/**
 * Pure email text helpers (no Node APIs): shared by the server and the admin
 * email preview so the preview matches exactly what is sent.
 */

/**
 * Insert administrator "additional instructions" before the sign-off
 * ("Regards,") when present, otherwise append them.
 */
export function composeText(body, additionalInstructions) {
  const text = String(body || "").replace(/\r\n?/g, "\n").trim();
  const extra = String(additionalInstructions || "").replace(/\r\n?/g, "\n").trim();
  if (!extra) return text;
  const block = `Additional instructions:\n${extra}`;
  const idx = text.lastIndexOf("\nRegards,");
  if (idx === -1) return `${text}\n\n${block}`;
  return `${text.slice(0, idx).trimEnd()}\n\n${block}\n${text.slice(idx)}`;
}

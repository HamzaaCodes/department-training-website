/**
 * Field-level encryption for CNIC / PMDC numbers.
 *
 *   * AES-256-GCM (authenticated encryption), random 96-bit IV per value.
 *   * Additional authenticated data binds each ciphertext to its field, so an
 *     encrypted CNIC cannot be swapped into the PMDC column (or vice versa).
 *   * Stored format:  v1:<iv>:<tag>:<ciphertext>   (base64url parts)
 *   * Duplicate detection uses a keyed HMAC-SHA256 ("lookup hash"), so equal
 *     values can be matched without decrypting and without a guessable hash.
 *   * Keys come ONLY from server environment variables and are never stored
 *     in the database or logged.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const VERSION = "v1";
const FIELDS = new Set(["cnic", "pmdc"]);

/**
 * Decode a 256-bit key given as base64 / base64url (44 or 43 characters) or
 * 64 hex characters. Strict: anything else (wrong length, stray characters,
 * an all-zero key) is rejected rather than silently repaired.
 * Error messages name the variable but never include its value.
 */
export function parseKey(raw, name = "key") {
  if (!raw || typeof raw !== "string" || !raw.trim()) throw new Error(`${name} is not configured`);
  const v = raw.trim();
  let buf;
  if (/^[0-9a-fA-F]{64}$/.test(v)) buf = Buffer.from(v, "hex");
  else if (/^[A-Za-z0-9+/]{43}=$/.test(v) || /^[A-Za-z0-9_-]{43}$/.test(v)) buf = Buffer.from(v.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  else throw new Error(`${name} must be 32 random bytes encoded as base64 (44 characters) or hex (64 characters)`);
  if (buf.length !== 32) throw new Error(`${name} must decode to exactly 32 bytes`);
  if (buf.every((b) => b === 0)) throw new Error(`${name} must not be all zeros`);
  return buf;
}

function aad(field) {
  if (!FIELDS.has(field)) throw new Error("Unknown encrypted field");
  return Buffer.from(`owl:${field}:${VERSION}`, "utf8");
}

export function encryptField(plaintext, field, key) {
  if (typeof plaintext !== "string" || plaintext.length === 0) throw new Error("Nothing to encrypt");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(field));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(":");
}

/**
 * Decrypt. `keys` may be a single key or an array (current key first, then
 * previous keys during a key rotation). Throws if the value was tampered with.
 */
export function decryptField(payload, field, keys) {
  const parts = String(payload || "").split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error("Unsupported ciphertext format");
  const [, ivB64, tagB64, ctB64] = parts;
  const list = Array.isArray(keys) ? keys.filter(Boolean) : [keys];
  for (const key of list) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
      decipher.setAAD(aad(field));
      decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      // try the next key
    }
  }
  throw new Error("Decryption failed");
}

/** Keyed lookup hash (hex) for duplicate detection. Input must be normalised. */
export function lookupHash(normalizedValue, field, hmacKey) {
  return createHmac("sha256", hmacKey).update(`${field}:${normalizedValue}`, "utf8").digest("hex");
}

/** Pseudonymous rate-limit bucket for an IP. The raw IP is never stored. */
export function ipBucket(ip, hmacKey) {
  return createHmac("sha256", hmacKey).update(`ip:${ip || "unknown"}`, "utf8").digest("hex").slice(0, 32);
}

export function sha256Hex(text) {
  return createHash("sha256").update(String(text)).digest("hex");
}

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Masked display, e.g. 36302-•••••••-1 / •••••-P */
export function maskValue(value) {
  const v = String(value || "");
  if (v.length <= 3) return "•".repeat(v.length);
  return v.slice(0, Math.min(2, v.length - 2)) + v.slice(2, -1).replace(/[A-Za-z0-9]/g, "•") + v.slice(-1);
}

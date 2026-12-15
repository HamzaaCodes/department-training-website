import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { encryptField, decryptField, lookupHash, parseKey, ipBucket, maskValue } from "../../server/lib/crypto.mjs";
import { composeText, renderEmailHtml, createResendMailer, escapeHtml } from "../../server/lib/email.mjs";
import { toCsv, csvCell } from "../../server/lib/csv.mjs";
import { senderAddress, readEnv } from "../../server/lib/env.mjs";

const key = randomBytes(32);

describe("field encryption (AES-256-GCM)", () => {
  it("round-trips and never stores plaintext", () => {
    const c = encryptField("36302-1234567-1", "cnic", key);
    expect(c.startsWith("v1:")).toBe(true);
    expect(c).not.toContain("36302");
    expect(decryptField(c, "cnic", key)).toBe("36302-1234567-1");
  });

  it("uses a random IV (same input → different ciphertext)", () => {
    expect(encryptField("12345-P", "pmdc", key)).not.toBe(encryptField("12345-P", "pmdc", key));
  });

  it("detects tampering", () => {
    const parts = encryptField("36302-1234567-1", "cnic", key).split(":");
    const ct = Buffer.from(parts[3], "base64url");
    ct[0] ^= 1;
    parts[3] = ct.toString("base64url");
    expect(() => decryptField(parts.join(":"), "cnic", key)).toThrow();
  });

  it("binds ciphertext to its field (cannot swap CNIC into PMDC)", () => {
    const c = encryptField("36302-1234567-1", "cnic", key);
    expect(() => decryptField(c, "pmdc", key)).toThrow();
  });

  it("fails with the wrong key and supports key rotation", () => {
    const oldKey = randomBytes(32);
    const c = encryptField("12345-P", "pmdc", oldKey);
    expect(() => decryptField(c, "pmdc", key)).toThrow();
    expect(decryptField(c, "pmdc", [key, oldKey])).toBe("12345-P");
  });

  it("produces deterministic keyed lookup hashes", () => {
    const h1 = lookupHash("36302-1234567-1", "cnic", key);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(lookupHash("36302-1234567-1", "cnic", key)).toBe(h1);
    expect(lookupHash("36302-1234567-1", "cnic", randomBytes(32))).not.toBe(h1);
    expect(lookupHash("36302-1234567-1", "pmdc", key)).not.toBe(h1);
  });

  it("parses base64 / hex keys and rejects short keys", () => {
    expect(parseKey(key.toString("base64")).equals(key)).toBe(true);
    expect(parseKey(key.toString("hex")).equals(key)).toBe(true);
    expect(() => parseKey("short")).toThrow(/32 random bytes/);
    expect(() => parseKey(undefined, "CNIC_ENCRYPTION_KEY")).toThrow(/not configured/);
  });

  it("pseudonymises IPs and masks values", () => {
    expect(ipBucket("1.2.3.4", key)).not.toContain("1.2.3.4");
    expect(maskValue("36302-1234567-1")).toBe("36•••-•••••••-1");
  });
});

describe("email rendering", () => {
  it("inserts additional instructions before the sign-off", () => {
    const out = composeText("Dear A,\n\nBody.\n\nRegards,\n\nTeam", "Bring your ID card.");
    expect(out).toBe("Dear A,\n\nBody.\n\nAdditional instructions:\nBring your ID card.\n\nRegards,\n\nTeam");
    expect(composeText("No sign-off", "Extra")).toBe("No sign-off\n\nAdditional instructions:\nExtra");
  });

  it("escapes HTML in content", () => {
    const html = renderEmailHtml('Dear <script>alert(1)</script> & "x"');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(escapeHtml("'")).toBe("&#39;");
  });

  it("formats the sender name", () => {
    expect(senderAddress(readEnv({ EMAIL_FROM: "reg@example.org" }))).toBe("Ophthalmic Wet Lab Registration Team <reg@example.org>");
    expect(senderAddress(readEnv({ EMAIL_FROM: "Team <reg@example.org>" }))).toBe("Team <reg@example.org>");
  });

  it("calls Resend with auth + idempotency headers, and surfaces failures", async () => {
    const calls = [];
    const okFetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "re_123" }), { status: 200 });
    };
    const env = readEnv({ RESEND_API_KEY: "re_key", EMAIL_FROM: "reg@example.org" });
    const result = await createResendMailer(env, okFetch).send({ to: ["a@b.org"], subject: "S", html: "<p>x</p>", text: "x", idempotencyKey: "k1" });
    expect(result.id).toBe("re_123");
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].init.headers.Authorization).toBe("Bearer re_key");
    expect(calls[0].init.headers["Idempotency-Key"]).toBe("k1");
    expect(JSON.parse(calls[0].init.body).from).toBe("Ophthalmic Wet Lab Registration Team <reg@example.org>");

    const failFetch = async () => new Response(JSON.stringify({ message: "domain not verified" }), { status: 403 });
    await expect(createResendMailer(env, failFetch).send({ to: ["a@b.org"], subject: "S", html: "", text: "" })).rejects.toThrow(/403.*domain not verified/);
    await expect(createResendMailer(readEnv({}), okFetch).send({ to: ["a@b.org"] })).rejects.toThrow(/not configured/);
  });
});

describe("CSV", () => {
  it("escapes quotes, commas and newlines", () => {
    expect(csvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
  });
  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+923001234567")).toBe("'+923001234567");
    expect(csvCell("@cmd")).toBe("'@cmd");
  });
  it("builds a CSV with BOM and header", () => {
    const csv = toCsv([{ key: "a", label: "A" }, { key: "b", label: "B" }], [{ a: 1, b: null }]);
    expect(csv).toBe("﻿A,B\r\n1,\r\n");
  });
});

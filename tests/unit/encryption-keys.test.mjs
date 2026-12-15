/**
 * Separate CNIC / PMDC encryption keys: parsing, validation, rotation and the
 * legacy single-key mode used by existing (testing) data. Keys are synthetic.
 */
import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { parseKey, encryptField, decryptField } from "../../server/lib/crypto.mjs";
import { readEnv, encryptionKeys, keyConfigErrors, pmdcUsesLegacyCnicKey } from "../../server/lib/env.mjs";
import { productionConfigErrors, readinessReport } from "../../server/lib/readiness.mjs";

const k = () => randomBytes(32).toString("base64");
const CNIC = k(), PMDC = k(), HMAC = k();
const env = (o = {}) => readEnv({ CNIC_ENCRYPTION_KEY: CNIC, PMDC_ENCRYPTION_KEY: PMDC, CNIC_LOOKUP_HMAC_KEY: HMAC, ...o });

describe("parseKey (strict)", () => {
  it("accepts 32-byte base64, base64url and hex keys", () => {
    const raw = randomBytes(32);
    for (const v of [raw.toString("base64"), raw.toString("base64url"), raw.toString("hex")]) expect(parseKey(v, "K").equals(raw)).toBe(true);
  });
  it.each([
    ["", /not configured/],
    ["short", /32 random bytes/],
    [randomBytes(31).toString("base64"), /32 random bytes/],
    [randomBytes(48).toString("base64"), /32 random bytes/],
    [k().slice(0, 40) + "!!!=", /32 random bytes/],
    [Buffer.alloc(32).toString("base64"), /all zeros/],
  ])("rejects %j", (v, msg) => {
    expect(() => parseKey(v, "CNIC_ENCRYPTION_KEY")).toThrow(msg);
  });
  it("never includes the key value in its error message", () => {
    const bad = "x".repeat(43) + "!";
    try { parseKey(bad, "PMDC_ENCRYPTION_KEY"); } catch (e) { expect(e.message).not.toContain(bad); expect(e.message).toContain("PMDC_ENCRYPTION_KEY"); }
  });
});

describe("separate field keys", () => {
  it("CNIC and PMDC are encrypted with different keys and cannot be cross-decrypted", () => {
    const e = env();
    const c = encryptionKeys(e, "cnic"), p = encryptionKeys(e, "pmdc");
    expect(c.current.equals(p.current)).toBe(false);
    const ct = encryptField("12345-P", "pmdc", p.current);
    expect(decryptField(ct, "pmdc", p.all)).toBe("12345-P");
    expect(() => decryptField(ct, "pmdc", c.all)).toThrow(/Decryption failed/);
  });

  it("refuses identical CNIC and PMDC keys", () => {
    expect(() => encryptionKeys(env({ PMDC_ENCRYPTION_KEY: CNIC }), "pmdc")).toThrow(/different/);
    expect(keyConfigErrors(env({ PMDC_ENCRYPTION_KEY: CNIC }))).toContain("CNIC_ENCRYPTION_KEY and PMDC_ENCRYPTION_KEY must be different keys.");
    expect(keyConfigErrors(env({ CNIC_LOOKUP_HMAC_KEY: PMDC })).join(" ")).toMatch(/PMDC_ENCRYPTION_KEY and CNIC_LOOKUP_HMAC_KEY must be different/);
  });

  it("requires a field name", () => {
    expect(() => encryptionKeys(env())).toThrow(/field must be/);
  });
});

describe("rotation", () => {
  it("decrypts values written under the previous key, encrypts with the new one", () => {
    const oldKey = k(), newKey = k();
    const before = encryptField("12345-P", "pmdc", parseKey(oldKey));
    const e = env({ PMDC_ENCRYPTION_KEY: newKey, PMDC_ENCRYPTION_KEY_PREVIOUS: oldKey });
    const keys = encryptionKeys(e, "pmdc");
    expect(decryptField(before, "pmdc", keys.all)).toBe("12345-P");
    const after = encryptField("12345-P", "pmdc", keys.current);
    expect(() => decryptField(after, "pmdc", [parseKey(oldKey)])).toThrow();
  });

  it("migrates legacy single-key data: PMDC_ENCRYPTION_KEY_PREVIOUS = the old CNIC key", () => {
    // Data written by the original design: PMDC encrypted with the CNIC key.
    const legacy = encryptField("54321-P", "pmdc", parseKey(CNIC));
    const e = env({ PMDC_ENCRYPTION_KEY: PMDC, PMDC_ENCRYPTION_KEY_PREVIOUS: CNIC });
    expect(keyConfigErrors(e)).toEqual([]);
    expect(decryptField(legacy, "pmdc", encryptionKeys(e, "pmdc").all)).toBe("54321-P");
  });

  it("rejects a PREVIOUS key without a current key", () => {
    expect(keyConfigErrors(env({ PMDC_ENCRYPTION_KEY: "", PMDC_ENCRYPTION_KEY_PREVIOUS: k() })).join(" ")).toMatch(/PREVIOUS is set but PMDC_ENCRYPTION_KEY is not/);
  });
});

describe("legacy single-key mode (testing data only)", () => {
  it("outside production, an unset PMDC key falls back to the CNIC key so existing data still decrypts", () => {
    const e = env({ PMDC_ENCRYPTION_KEY: "" });
    expect(pmdcUsesLegacyCnicKey(e)).toBe(true);
    const legacy = encryptField("54321-P", "pmdc", parseKey(CNIC));
    expect(decryptField(legacy, "pmdc", encryptionKeys(e, "pmdc").all)).toBe("54321-P");
    expect(keyConfigErrors(e)).toEqual([]);
  });

  it("in production, a separate PMDC key is mandatory", () => {
    const e = env({ PMDC_ENCRYPTION_KEY: "", CONTEXT: "production" });
    expect(() => encryptionKeys(e, "pmdc")).toThrow(/PMDC_ENCRYPTION_KEY is not configured/);
    expect(productionConfigErrors(e).join(" ")).toMatch(/PMDC_ENCRYPTION_KEY is not configured/);
  });

  it("the System status card flags the missing separate key without showing any key", () => {
    const e = env({ PMDC_ENCRYPTION_KEY: "", CONTEXT: "production" });
    const report = readinessReport(e, "resend");
    const pmdc = report.checks.find((c) => c.id === "encryption_pmdc");
    expect(pmdc.status).toBe("error");
    expect(JSON.stringify(report)).not.toContain(CNIC);
    expect(JSON.stringify(readinessReport(env(), "resend"))).not.toMatch(new RegExp([CNIC, PMDC, HMAC].map((x) => x.replace(/[+/=]/g, "\\$&")).join("|")));
  });
});

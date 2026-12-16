/**
 * The Register button may only ever send visitors to an HTTPS Google Forms URL.
 * Anything else must be rejected (→ "Registration will open soon." message).
 */
import { describe, it, expect } from "vitest";
import { approvedFormUrl, resolveRegistrationFormUrl } from "../../src/lib/registrationForm.js";

// Synthetic test identifiers only: not real forms.
const LONG = "https://docs.google.com/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform";
const SHORT = "https://forms.gle/SyntheticTest01";

describe("approvedFormUrl", () => {
  it.each([
    LONG,
    "https://docs.google.com/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform?usp=sf_link",
    "https://docs.google.com/forms/d/1SyntheticEditableFormId000000/viewform",
    "https://docs.google.com/forms/u/0/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform",
    "https://DOCS.google.com/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform",
    SHORT,
    `  ${SHORT}  `,
  ])("accepts %s", (url) => {
    const out = approvedFormUrl(url);
    expect(out).not.toBe("");
    expect(out.startsWith("https://")).toBe(true);
  });

  it("drops the fragment", () => {
    expect(approvedFormUrl(`${LONG}#x`)).toBe(LONG);
  });

  it.each([
    [undefined],
    [null],
    [42],
    [""],
    ["   "],
    ["[REPLACE_WITH_GOOGLE_FORM_URL]"],
    ["not a url"],
    ["/registration/"],
    ["//docs.google.com/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform"],
    ["http://docs.google.com/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform"],
    ["http://forms.gle/SyntheticTest01"],
    ["javascript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["https://evil.example/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform"],
    ["https://docs.google.com.evil.example/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform"],
    ["https://evil.example/?u=https://docs.google.com/forms/d/e/x/viewform"],
    ["https://docs.google.com/document/d/1SyntheticEditableFormId000000/edit"],
    ["https://docs.google.com/forms/"],
    ["https://docs.google.com/url?q=https://evil.example"],
    ["https://www.google.com/url?q=https://evil.example"],
    ["https://forms.gle/"],
    ["https://forms.gle/abc/../../evil"],
    ["https://user:pass@docs.google.com/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform"],
    ["https://docs.google.com:8443/forms/d/e/1FAIpQLSeSYNTHETICTESTFORMID000000/viewform"],
    ['https://forms.gle/SyntheticTest01" onmouseover="alert(1)'],
    ["https://forms.gle/Synthetic<script>"],
  ])("rejects %j", (value) => {
    expect(approvedFormUrl(value)).toBe("");
  });
});

describe("resolveRegistrationFormUrl", () => {
  it("is empty (→ 'Registration will open soon.') when nothing is configured", () => {
    expect(resolveRegistrationFormUrl({}, "")).toBe("");
    expect(resolveRegistrationFormUrl(undefined, "")).toBe("");
    expect(resolveRegistrationFormUrl({ PUBLIC_REGISTRATION_FORM_URL: "" }, "")).toBe("");
  });

  it("uses PUBLIC_REGISTRATION_FORM_URL when it is an approved Google Form", () => {
    expect(resolveRegistrationFormUrl({ PUBLIC_REGISTRATION_FORM_URL: SHORT }, "")).toBe(SHORT);
  });

  it("falls back to the site configuration when the variable is unset or blank", () => {
    expect(resolveRegistrationFormUrl({}, LONG)).toBe(LONG);
    expect(resolveRegistrationFormUrl({ PUBLIC_REGISTRATION_FORM_URL: "  " }, LONG)).toBe(LONG);
  });

  it("never redirects for an invalid variable, even if the configuration has a URL", () => {
    expect(resolveRegistrationFormUrl({ PUBLIC_REGISTRATION_FORM_URL: "https://evil.example/" }, LONG)).toBe("");
  });
});

import { describe, it, expect } from "vitest";
import {
  validateRegistration,
  validateFields,
  validateRegistrationPatch,
  normalizeCnic,
  normalizeMobile,
  normalizeEmail,
  normalizePmdc,
  FORM_STEPS,
  REGISTRATION_FIELDS,
} from "../../server/lib/validation.mjs";

const WS = "8c4668f0-fed9-4d4b-adf1-af9477624511";
const valid = () => ({
  full_name: "  Ayesha   Khan ",
  father_name: "Imran Khan",
  cnic: "3630212345671",
  designation: "RESIDENT",
  training_year: "Year 2",
  institution: "Nishtar Hospital",
  pmdc_number: "12345-p",
  mobile_number: "0300-1234567",
  email: "Ayesha@Example.ORG",
  workshop_id: WS,
  phaco_experience: "SUPERVISED",
  cases_performed: "12",
  learning_expectations: "Better suturing.",
  declaration_accepted: true,
});

describe("public registration validation", () => {
  it("accepts a valid registration and normalises values", () => {
    const r = validateRegistration(valid());
    expect(r.valid).toBe(true);
    expect(r.data).toMatchObject({
      full_name: "Ayesha Khan",
      cnic: "36302-1234567-1",
      id_document_type: "CNIC",
      pmdc_number: "12345-P",
      mobile_number: "03001234567",
      email: "Ayesha@example.org",
      cases_performed: 12,
      designation_other: null,
      declaration_accepted: true,
    });
  });

  it("reports every missing required field", () => {
    const r = validateRegistration({});
    expect(r.valid).toBe(false);
    for (const f of ["full_name", "father_name", "cnic", "pmdc_number", "designation", "training_year", "institution",
      "mobile_number", "email", "workshop_id", "phaco_experience", "learning_expectations", "declaration_accepted"]) {
      expect(r.errors[f], f).toBeTruthy();
    }
  });

  it("rejects invalid CNIC formats", () => {
    for (const bad of ["12345", "36302-123456-1", "36302-12345671-1", "abcde-1234567-1", "363021234567"]) {
      const r = validateRegistration({ ...valid(), cnic: bad });
      expect(r.errors.cnic, bad).toMatch(/13-digit CNIC/);
    }
    expect(normalizeCnic("36302-1234567-1")).toBe("36302-1234567-1");
  });

  it("requires the PMDC registration number", () => {
    expect(validateRegistration({ ...valid(), pmdc_number: "" }).errors.pmdc_number).toMatch(/required/);
    expect(validateRegistration({ ...valid(), pmdc_number: "   " }).errors.pmdc_number).toMatch(/required/);
    expect(validateRegistration({ ...valid(), pmdc_number: "ABC" }).errors.pmdc_number).toBeTruthy();
    expect(normalizePmdc("12345-p")).toBe("12345-P");
  });

  it("rejects invalid email addresses", () => {
    for (const bad of ["plainaddress", "a@b", "a@@b.com", "a b@c.com", "x@-bad.com"]) {
      expect(validateRegistration({ ...valid(), email: bad }).errors.email, bad).toBeTruthy();
    }
    expect(normalizeEmail("User.Name+tag@Mail.Example.com")).toBe("User.Name+tag@mail.example.com");
  });

  it("requires the declaration to be accepted", () => {
    expect(validateRegistration({ ...valid(), declaration_accepted: false }).errors.declaration_accepted).toBeTruthy();
  });

  it("requires a description when designation is Other", () => {
    expect(validateRegistration({ ...valid(), designation: "OTHER" }).errors.designation_other).toBeTruthy();
    const ok = validateRegistration({ ...valid(), designation: "OTHER", designation_other: "Medical Officer" });
    expect(ok.valid).toBe(true);
    expect(ok.data.designation_other).toBe("Medical Officer");
  });

  it("accepts N/A for cases performed and training year", () => {
    const r = validateRegistration({ ...valid(), cases_performed: "N/A", training_year: "N/A", phaco_experience: "NOT_APPLICABLE" });
    expect(r.valid).toBe(true);
    expect(r.data.cases_performed).toBeNull();
  });

  it("normalises international mobile numbers", () => {
    expect(normalizeMobile("+92 300 1234567")).toBe("+923001234567");
    expect(normalizeMobile("0092 300 1234567")).toBe("+923001234567");
    expect(normalizeMobile("12345")).toBeNull();
  });

  it("rejects foreign IDs unless the department enables them", () => {
    const input = { ...valid(), id_document_type: "FOREIGN_ID", cnic: "P1234567" };
    expect(validateRegistration(input).errors.id_document_type).toMatch(/CNIC is required/);
    const r = validateRegistration(input, { accept_foreign_id: true });
    expect(r.valid).toBe(true);
    expect(r.data.cnic).toBe("P1234567");
  });

  it("uses the configurable PMDC pattern", () => {
    const strict = { pmdc_pattern: "^\\d{4,6}-[PD]$" };
    expect(validateRegistration({ ...valid(), pmdc_number: "12345-P" }, strict).valid).toBe(true);
    expect(validateRegistration({ ...valid(), pmdc_number: "A12345" }, strict).errors.pmdc_number).toBeTruthy();
  });

  it("strips control characters and rejects names with digits", () => {
    expect(validateRegistration({ ...valid(), full_name: "Ali\u0000 Raza" }).data.full_name).toBe("Ali Raza");
    expect(validateRegistration({ ...valid(), full_name: "R2D2" }).errors.full_name).toBeTruthy();
  });

  it("form steps cover every field exactly once", () => {
    expect(FORM_STEPS.flat().sort()).toEqual([...REGISTRATION_FIELDS].sort());
    expect(validateFields(valid(), FORM_STEPS[0]).valid).toBe(true);
  });

  it("validates admin patches and rejects non-editable fields", () => {
    const ok = validateRegistrationPatch({ institution: "Mayo Hospital", admin_remarks: "Called" }, {}, {});
    expect(ok.valid).toBe(true);
    const bad = validateRegistrationPatch({ status: "APPROVED", registration_number: "X" }, {}, {});
    expect(bad.valid).toBe(false);
    expect(bad.errors.status).toBeTruthy();
    expect(bad.errors.registration_number).toBeTruthy();
  });
});

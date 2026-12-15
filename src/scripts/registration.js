/**
 * Multi-step registration form.
 * Validation uses the SAME rules as the server (shared module); the server
 * re-validates everything and is the only authority.
 */
import { validateFields, FORM_STEPS, DESIGNATIONS, PHACO_LEVELS, labelFor, mergeEligibility } from "../../server/lib/validation.mjs";
import { initAvailabilityBlocks, el, statusBadge, seatsText } from "./availability.js";

const root = document.querySelector("[data-reg-root]");
const form = root?.querySelector("[data-reg-form]");

if (form) {
  const steps = [...form.querySelectorAll("[data-step]")];
  const stepperItems = [...root.querySelectorAll("[data-stepper-item]")];
  const prevBtn = form.querySelector("[data-prev]");
  const nextBtn = form.querySelector("[data-next]");
  const submitBtn = form.querySelector("[data-submit]");
  const submitLabel = form.querySelector("[data-submit-label]");
  const alertBox = form.querySelector("[data-form-alert]");
  const wsOptions = form.querySelector("[data-workshop-options]");
  const casesInput = form.querySelector("#cases_performed");
  const casesNa = form.querySelector("[data-cases-na]");
  const learn = form.querySelector("#learning_expectations");
  const charCount = form.querySelector("[data-char-count]");

  let current = 0;
  let eligibility = mergeEligibility({});
  let workshops = [];
  let submitting = false;

  // ------------------------------------------------------------------ values
  function values() {
    const fd = new FormData(form);
    const v = Object.fromEntries(fd.entries());
    v.declaration_accepted = form.querySelector('[name="declaration_accepted"]').checked;
    v.cases_performed = casesNa.checked ? "N/A" : (v.cases_performed ?? "");
    v.id_document_type = v.id_document_type || "CNIC";
    return v;
  }

  // ------------------------------------------------------------------ errors
  function clearErrors(fields) {
    for (const f of fields) {
      const box = form.querySelector(`[data-error-for="${f}"]`);
      if (box) box.textContent = "";
      form.querySelectorAll(`[name="${f}"]`).forEach((input) => input.removeAttribute("aria-invalid"));
    }
  }

  function showErrors(errors) {
    let first = null;
    for (const [field, message] of Object.entries(errors)) {
      const box = form.querySelector(`[data-error-for="${field}"]`);
      if (box) box.textContent = message;
      const inputs = form.querySelectorAll(`[name="${field}"]`);
      inputs.forEach((input) => input.setAttribute("aria-invalid", "true"));
      if (!first && inputs[0]) first = inputs[0];
    }
    return first;
  }

  function showAlert(message, tone = "error") {
    alertBox.textContent = message;
    alertBox.dataset.tone = tone;
    alertBox.hidden = !message;
    if (message) alertBox.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function validateStep(index) {
    const fields = FORM_STEPS[index];
    clearErrors(fields);
    const result = validateFields(values(), fields, eligibility);
    if (index === 1 && result.valid) {
      const w = workshops.find((x) => x.id === values().workshop_id);
      if (!w || w.status === "FULL" || w.status === "CLOSED") {
        result.valid = false;
        result.errors.workshop_id = "This workshop is not available. Please choose another.";
      }
    }
    if (!result.valid) {
      const first = showErrors(result.errors);
      first?.focus();
    }
    return result.valid;
  }

  // ------------------------------------------------------------------ steps
  function goTo(index, { focus = true } = {}) {
    current = Math.max(0, Math.min(index, steps.length - 1));
    steps.forEach((s, i) => (s.hidden = i !== current));
    stepperItems.forEach((item, i) => {
      item.classList.toggle("is-current", i === current);
      item.classList.toggle("is-done", i < current);
      const state = item.querySelector("[data-stepper-state]");
      if (state) state.textContent = i === current ? "(current step)" : i < current ? "(completed)" : "";
      if (i === current) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    prevBtn.hidden = current === 0;
    nextBtn.hidden = current === steps.length - 1;
    submitBtn.hidden = current !== steps.length - 1;
    if (current === steps.length - 1) renderReview();
    if (focus) {
      const legend = steps[current].querySelector(".reg-step__title");
      legend?.setAttribute("tabindex", "-1");
      legend?.focus({ preventScroll: true });
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  nextBtn.addEventListener("click", () => {
    showAlert("");
    if (validateStep(current)) goTo(current + 1);
  });
  prevBtn.addEventListener("click", () => {
    showAlert("");
    goTo(current - 1);
  });

  // Enter key in a text input advances instead of submitting early.
  form.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.type !== "checkbox" && current < steps.length - 1) {
      e.preventDefault();
      nextBtn.click();
    }
  });

  // ------------------------------------------------------------------ dynamic fields
  const designation = form.querySelector("#designation");
  const otherWrap = form.querySelector("[data-designation-other]");
  designation.addEventListener("change", () => {
    otherWrap.hidden = designation.value !== "OTHER";
  });

  const cnicLabel = form.querySelector("[data-cnic-label]");
  const cnicHint = form.querySelector("[data-cnic-hint]");
  const cnicInput = form.querySelector("#cnic");
  form.querySelectorAll('[name="id_document_type"]').forEach((r) =>
    r.addEventListener("change", () => {
      const foreign = values().id_document_type === "FOREIGN_ID";
      cnicLabel.textContent = foreign ? "Passport / national ID number" : "CNIC / National ID card number";
      cnicHint.textContent = foreign ? "As shown on your passport or national ID card." : "13 digits; dashes are optional.";
      cnicInput.placeholder = foreign ? "" : "36302-1234567-1";
      cnicInput.inputMode = foreign ? "text" : "numeric";
    })
  );

  // Auto-format CNIC as the user types (Pakistani CNIC only).
  cnicInput.addEventListener("input", () => {
    if (values().id_document_type !== "CNIC") return;
    const d = cnicInput.value.replace(/\D/g, "").slice(0, 13);
    const parts = [d.slice(0, 5), d.slice(5, 12), d.slice(12)].filter(Boolean);
    const formatted = parts.join("-");
    if (formatted !== cnicInput.value) cnicInput.value = formatted;
  });

  casesNa.addEventListener("change", () => {
    casesInput.disabled = casesNa.checked;
    if (casesNa.checked) casesInput.value = "";
  });
  form.querySelectorAll('[name="phaco_experience"]').forEach((r) =>
    r.addEventListener("change", () => {
      if (r.checked && r.value === "NOT_APPLICABLE" && !casesNa.checked) casesNa.click();
    })
  );
  learn.addEventListener("input", () => (charCount.textContent = String(learn.value.length)));

  // ------------------------------------------------------------------ workshops
  function renderWorkshopOptions() {
    const selected = values().workshop_id;
    if (!workshops.length) {
      wsOptions.replaceChildren(el("p", { class: "field-hint", text: "No workshops are open for registration at the moment." }));
      return;
    }
    wsOptions.replaceChildren(
      ...workshops.map((w) => {
        const unavailable = w.status === "FULL" || w.status === "CLOSED";
        const id = `ws-${w.id}`;
        const input = el("input", {
          type: "radio",
          name: "workshop_id",
          value: w.id,
          id,
          disabled: unavailable,
          "aria-describedby": `${id}-seats`,
        });
        if (selected === w.id && !unavailable) input.checked = true;
        return el(
          "label",
          { class: `ws-option${unavailable ? " is-disabled" : ""}`, for: id },
          input,
          el(
            "span",
            { class: "ws-option__body" },
            el("span", { class: "ws-option__name", text: w.name }),
            el("span", { class: "ws-option__figures", id: `${id}-seats` }, `${w.approved} / ${w.capacity} approved · `, el("strong", { text: seatsText(w) }))
          ),
          statusBadge(w.status)
        );
      })
    );
  }

  function applyEligibility() {
    form.querySelector("[data-foreign-id-choice]").hidden = !eligibility.accept_foreign_id;
    if (!eligibility.accept_foreign_id) form.querySelector('[name="id_document_type"][value="CNIC"]').checked = true;
    const hint = form.querySelector("[data-pmdc-hint]");
    if (eligibility.pmdc_hint) hint.textContent = eligibility.pmdc_hint;
    const allowed = eligibility.allowed_designations || [];
    designation.querySelectorAll("option[value]").forEach((opt) => {
      if (opt.value) opt.hidden = opt.disabled = !allowed.includes(opt.value);
    });
  }

  const availability = initAvailabilityBlocks({
    onData(data) {
      workshops = data.workshops;
      eligibility = mergeEligibility(data.eligibility);
      renderWorkshopOptions();
      applyEligibility();
    },
  });

  // Preselect a workshop from ?workshop=<slug>
  availability.then(({ data }) => {
    const slug = new URLSearchParams(location.search).get("workshop");
    const w = data?.workshops.find((x) => x.slug === slug);
    if (w) {
      const input = form.querySelector(`#ws-${w.id}`);
      if (input && !input.disabled) input.checked = true;
    }
    if (!data) wsOptions.replaceChildren(el("p", { class: "field-hint", text: "Workshops could not be loaded. Please refresh the page." }));
  });

  form.querySelector("[data-refresh-availability]").addEventListener("click", async () => {
    const { refresh } = await availability;
    await refresh();
  });

  // ------------------------------------------------------------------ review
  function renderReview() {
    const v = values();
    const w = workshops.find((x) => x.id === v.workshop_id);
    const maskedId = v.cnic ? `${v.cnic.slice(0, 3)}${"•".repeat(Math.max(v.cnic.length - 4, 0))}${v.cnic.slice(-1)}` : "";
    const rows = [
      ["Full name", v.full_name],
      ["Father's name", v.father_name],
      [v.id_document_type === "FOREIGN_ID" ? "Passport / national ID" : "CNIC", maskedId],
      ["PMDC registration number", (v.pmdc_number || "").toUpperCase().replace(/\s+/g, "")],
      ["Designation", v.designation === "OTHER" ? `Other: ${v.designation_other || ""}` : labelFor(DESIGNATIONS, v.designation)],
      ["Year of training", v.training_year],
      ["Institution", v.institution],
      ["Mobile / WhatsApp", v.mobile_number],
      ["Email", v.email],
      ["Workshop", w?.name || ""],
      ["Phaco experience", labelFor(PHACO_LEVELS, v.phaco_experience)],
      ["Cases performed", v.cases_performed === "N/A" || v.cases_performed === "" ? "N/A" : v.cases_performed],
    ];
    const review = form.querySelector("[data-review]");
    review.replaceChildren(
      el("h3", { class: "review__title", text: "Check your details" }),
      el("dl", { class: "review__list" }, ...rows.map(([k, val]) => el("div", { class: "review__row" }, el("dt", { text: k }), el("dd", { text: val || "—" })))),
      el(
        "div",
        { class: "review__edit" },
        ...["Edit participant details", "Change workshop", "Edit session details"].map((label, i) =>
          el("button", { type: "button", class: "link-btn", text: label, onclick: () => goTo(i) })
        )
      )
    );
  }

  // ------------------------------------------------------------------ submit
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submitting) return;
    showAlert("");

    // Validate every step; jump to the first one with errors.
    for (let i = 0; i < steps.length; i += 1) {
      if (!validateStep(i)) {
        if (i !== current) {
          goTo(i, { focus: false });
          validateStep(i);
        }
        return;
      }
    }

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.setAttribute("aria-busy", "true");
    submitLabel.textContent = "Submitting…";
    try {
      const res = await fetch("/api/submit-registration", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(values()),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        try {
          sessionStorage.setItem("owl-email-notifications", data.email_notifications === false ? "0" : "1");
        } catch {
          /* storage unavailable: the success page keeps its default text */
        }
        form.reset();
        location.assign("/registration/success/");
        return;
      }
      const err = data.error || {};
      if (res.status === 422 && err.fields) {
        const stepWithError = FORM_STEPS.findIndex((fields) => fields.some((f) => err.fields[f]));
        goTo(stepWithError >= 0 ? stepWithError : 0, { focus: false });
        showErrors(err.fields)?.focus();
        showAlert(err.message || "Please correct the highlighted fields.");
      } else if (res.status === 409) {
        const { refresh } = await availability;
        await refresh();
        goTo(1, { focus: false });
        showAlert(err.message || "The selected workshop is no longer available. Please choose another.");
      } else if (res.status === 429) {
        showAlert(err.message || "Too many attempts. Please try again later.");
      } else {
        showAlert(err.message || "We could not submit your application. Please try again in a moment.");
      }
    } catch {
      showAlert("Network error: your application was not submitted. Please check your connection and try again.");
    } finally {
      submitting = false;
      submitBtn.disabled = false;
      submitBtn.removeAttribute("aria-busy");
      submitLabel.textContent = "Submit application";
    }
  });

  goTo(0, { focus: false });
}

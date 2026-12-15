import { initAdminPage, api, el, statusPill, formatDate } from "./core.js";
import { registrationDetailPath } from "../../../server/lib/admin-urls.mjs";

const form = document.querySelector("[data-filters]");
const body = document.querySelector("[data-list-body]");
const pager = document.querySelector("[data-pager]");
const summary = document.querySelector("[data-list-summary]");
const pageSize = document.querySelector("[data-page-size]");
const FILTER_KEYS = ["search", "workshop_id", "status", "designation", "institution", "date_from", "date_to"];

function stateFromUrl() {
  const p = new URLSearchParams(location.search);
  const state = { page: Number(p.get("page")) || 1, page_size: Number(p.get("page_size")) || 25 };
  for (const k of FILTER_KEYS) if (p.get(k)) state[k] = p.get(k);
  return state;
}

function fillForm(state) {
  for (const k of FILTER_KEYS) if (form.elements[k]) form.elements[k].value = state[k] || "";
  pageSize.value = String(state.page_size);
}

function toQuery(state) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) if (v !== "" && v !== undefined && v !== null) p.set(k, String(v));
  return p.toString();
}

async function load(state, push = false) {
  const qs = toQuery(state);
  if (push) history.pushState(null, "", `?${qs}`);
  body.replaceChildren(el("tr", {}, el("td", { colspan: 8, class: "adm-muted", text: "Loading…" })));
  try {
    const data = await api(`/api/admin-list-registrations?${qs}`);
    render(data, state);
  } catch (err) {
    body.replaceChildren(el("tr", {}, el("td", { colspan: 8, class: "adm-error", text: err.message })));
  }
}

function render(data, state) {
  const from = data.total === 0 ? 0 : (data.page - 1) * data.page_size + 1;
  const to = Math.min(data.page * data.page_size, data.total);
  summary.textContent = `Registrations (${from}–${to} of ${data.total})`;
  if (!data.rows.length) {
    body.replaceChildren(el("tr", {}, el("td", { colspan: 8, class: "adm-muted", text: "No registrations match these filters." })));
  } else {
    body.replaceChildren(
      ...data.rows.map((r) =>
        el(
          "tr",
          {},
          el("td", { "data-label": "Ref." }, el("a", { href: registrationDetailPath(r.id), class: "adm-mono", text: r.application_reference }), r.registration_number ? el("small", { class: "adm-sub adm-mono", text: r.registration_number }) : null),
          el("td", { "data-label": "Participant" }, el("strong", { text: r.full_name }), el("small", { class: "adm-sub", text: r.email })),
          el("td", { "data-label": "Institution", text: r.institution }),
          el("td", { "data-label": "Designation", text: r.designation_label }),
          el("td", { "data-label": "Workshop", text: r.workshop_name }),
          el("td", { "data-label": "Submitted", text: formatDate(r.submitted_at) }),
          el("td", { "data-label": "Status" }, statusPill(r.status), r.payment_status === "PAID" ? el("small", { class: "adm-sub", text: "Fee paid" }) : null),
          el("td", { class: "adm-table__actions" }, el("a", { class: "btn btn--sm btn--outline", href: registrationDetailPath(r.id), text: "Review" }))
        )
      )
    );
  }

  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  const btn = (label, page, disabled, current) =>
    el("button", {
      type: "button",
      class: `adm-pager__btn${current ? " is-current" : ""}`,
      disabled,
      "aria-current": current ? "page" : null,
      "aria-label": typeof label === "number" ? `Page ${label}` : label,
      text: String(label),
      onclick: () => load({ ...state, page }, true),
    });
  const nums = [];
  for (let i = Math.max(1, data.page - 2); i <= Math.min(pages, data.page + 2); i += 1) nums.push(btn(i, i, false, i === data.page));
  pager.replaceChildren(btn("Previous", data.page - 1, data.page <= 1), ...nums, btn("Next", data.page + 1, data.page >= pages));
}

async function init() {
  await initAdminPage();
  const { workshops } = await api("/api/admin-workshops");
  const select = document.querySelector("[data-workshop-filter]");
  select.append(...workshops.map((w) => el("option", { value: w.id, text: w.name })));
  const state = stateFromUrl();
  fillForm(state);

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const next = { page: 1, page_size: Number(pageSize.value) };
    for (const k of FILTER_KEYS) {
      const v = form.elements[k]?.value?.trim();
      if (v) next[k] = v;
    }
    load(next, true);
  });
  form.addEventListener("reset", () => setTimeout(() => load({ page: 1, page_size: Number(pageSize.value) }, true)));
  pageSize.addEventListener("change", () => load({ ...stateFromUrl(), page: 1, page_size: Number(pageSize.value) }, true));
  window.addEventListener("popstate", () => {
    const s = stateFromUrl();
    fillForm(s);
    load(s);
  });
  load(state);
}

init().catch(() => {});

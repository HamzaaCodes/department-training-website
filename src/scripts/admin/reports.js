import { initAdminPage, api, el, toast, downloadFile, setBusy, STATUS_LABELS, formatDate } from "./core.js";

const form = document.querySelector("[data-report-form]");
const area = document.querySelector("[data-print-area]");

function filterQuery() {
  const p = new URLSearchParams();
  for (const name of ["workshop_id", "status", "designation", "institution", "date_from", "date_to"]) {
    const v = form.elements.namedItem(name)?.value?.trim();
    if (v) p.set(name, v);
  }
  return p;
}

async function printList() {
  const p = filterQuery();
  if (!p.get("status")) p.set("status", "APPROVED");
  p.set("format", "json");
  const { rows } = await api(`/api/admin-export-registrations?${p}`);
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.workshop_name)) groups.set(r.workshop_name, []);
    groups.get(r.workshop_name).push(r);
  }
  const status = STATUS_LABELS[p.get("status")] || p.get("status");
  area.replaceChildren(
    el(
      "div",
      { class: "print-toolbar no-print" },
      el("p", { text: `${rows.length} participant(s) · ${status}` }),
      el("button", { type: "button", class: "btn btn--sm", text: "Print", onclick: () => window.print() })
    ),
    ...(groups.size
      ? [...groups.entries()].map(([name, list]) =>
          el(
            "article",
            { class: "print-sheet" },
            el("header", { class: "print-sheet__head" },
              el("p", { text: "Ophthalmic Wet Lab · Department of Ophthalmology, Nishtar Hospital, Multan" }),
              el("h2", { text: name }),
              el("p", { class: "adm-muted", text: `${status} participants: ${list.length} · Printed ${formatDate(new Date())}` })),
            el(
              "table",
              { class: "adm-table print-table" },
              el("thead", {}, el("tr", {}, ...["#", "Reg. No.", "Participant", "Designation", "Institution", "Mobile", "Signature"].map((h) => el("th", { scope: "col", text: h })))),
              el(
                "tbody",
                {},
                ...list.map((r, i) =>
                  el("tr", {}, el("td", { text: String(i + 1) }), el("td", { class: "adm-mono", text: r.registration_number || r.application_reference }), el("td", { text: r.full_name }), el("td", { text: r.designation }), el("td", { text: r.institution }), el("td", { text: r.mobile_number }), el("td", { class: "print-sign" }))
                )
              )
            )
          )
        )
      : [el("p", { class: "adm-muted", text: "No participants match these filters." })])
  );
  area.scrollIntoView({ behavior: "smooth" });
}

async function init() {
  await initAdminPage();
  const { workshops } = await api("/api/admin-workshops");
  document.querySelector("[data-report-workshops]").append(...workshops.map((w) => el("option", { value: w.id, text: w.name })));

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector("[data-download]");
    setBusy(btn, true, "Preparing…");
    try {
      await downloadFile(`/api/admin-export-registrations?${filterQuery()}`, "registrations.csv");
      toast("CSV downloaded.");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(btn, false);
    }
  });
  form.querySelector("[data-print-list]").addEventListener("click", () => printList().catch((err) => toast(err.message, "error")));
}

init().catch(() => {});

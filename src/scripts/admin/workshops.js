import { initAdminPage, api, el, toast, setBusy } from "./core.js";
import { statusBadge } from "../availability.js";

const container = document.querySelector("[data-workshops]");

function toggle(name, label, checked, help) {
  const input = el("input", { type: "checkbox", name, id: `${name}-${Math.random().toString(36).slice(2)}` });
  input.checked = checked;
  return el("label", { class: "adm-switch" }, input, el("span", { class: "adm-switch__track", "aria-hidden": "true" }), el("span", {}, el("strong", { text: label }), el("small", { class: "adm-muted", text: help })));
}

function workshopCard(w) {
  // Native validation stays on: the capacity input's min is the approved count.
  const form = el("form", { class: "adm-form-grid" });
  const field = (name, label, attrs, value) => {
    const fid = `${name}-${w.id}`;
    const node = attrs.tag === "textarea" ? el("textarea", { class: "adm-input", id: fid, name, rows: 2, maxlength: 2000 }) : el("input", { class: "adm-input", id: fid, name, ...attrs });
    node.value = value ?? "";
    return el("div", { class: attrs.wide ? "adm-span-2" : "" }, el("label", { class: "adm-label", for: fid, text: label }), node);
  };
  const errorBox = el("p", { class: "adm-error adm-span-2", role: "alert" });
  const save = el("button", { type: "submit", class: "btn btn--sm", text: "Save changes" });
  form.append(
    field("name", "Workshop name", { maxlength: 200, wide: true }, w.name),
    field("capacity", "Maximum capacity", { type: "number", min: w.approved, max: 10000 }, w.capacity),
    field("limited_seats_threshold", '"Limited seats" when remaining ≤', { type: "number", min: 0 }, w.limited_seats_threshold),
    field("sort_order", "Display order", { type: "number" }, w.sort_order),
    field("description", "Public description (optional)", { tag: "textarea", wide: true }, w.description),
    el("div", { class: "adm-span-2 adm-switches" },
      toggle("registration_open", "Registration open", w.registration_open, "Accept new public applications"),
      toggle("enabled", "Workshop enabled", w.enabled, "Disabled workshops are hidden and cannot be approved into")),
    errorBox,
    el("div", { class: "adm-span-2" }, save)
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorBox.textContent = "";
    const f = (n) => form.elements.namedItem(n);
    const body = {
      id: w.id,
      name: f("name").value,
      capacity: Number(f("capacity").value),
      limited_seats_threshold: Number(f("limited_seats_threshold").value),
      sort_order: Number(f("sort_order").value),
      description: f("description").value,
      registration_open: f("registration_open").checked,
      enabled: f("enabled").checked,
    };
    setBusy(save, true, "Saving…");
    try {
      await api("/api/admin-update-workshop", { method: "PATCH", body });
      toast("Workshop saved.");
      await load();
    } catch (err) {
      errorBox.textContent = err.message;
      setBusy(save, false);
    }
  });

  const pct = w.capacity ? Math.min(100, Math.round((w.approved / w.capacity) * 100)) : 100;
  return el(
    "section",
    { class: "adm-card adm-workshop" },
    el("div", { class: "adm-card__head" }, el("h2", { text: w.name }), statusBadge(w.availability_status)),
    el("div", { class: "meter" }, el("span", { class: "meter__fill", style: `width:${pct}%` })),
    el(
      "ul",
      { class: "adm-ws-stats" },
      ...[
        ["Capacity", w.capacity],
        ["Approved", w.approved],
        ["Remaining", w.remaining],
        ["Pending", w.pending],
        ["Waitlisted", w.waitlisted],
      ].map(([k, v]) => el("li", {}, el("strong", { text: String(v) }), el("span", { text: k })))
    ),
    el("a", { class: "link-btn", href: `/admin/registrations/?workshop_id=${w.id}`, text: "View registrations for this workshop →" }),
    el("details", { class: "adm-edit" }, el("summary", { text: "Edit workshop" }), form)
  );
}

async function load() {
  const { workshops } = await api("/api/admin-workshops");
  container.replaceChildren(...workshops.map(workshopCard));
}

async function init() {
  await initAdminPage();
  await load();
  const add = document.querySelector("[data-add-workshop]");
  add.addEventListener("submit", async (e) => {
    e.preventDefault();
    const box = document.querySelector("[data-add-error]");
    box.textContent = "";
    try {
      await api("/api/admin-update-workshop", {
        method: "POST",
        body: {
          name: add.elements.namedItem("name").value,
          capacity: Number(add.elements.namedItem("capacity").value),
          limited_seats_threshold: Number(add.elements.namedItem("limited_seats_threshold").value || 0),
          description: add.elements.namedItem("description").value,
          registration_open: false,
        },
      });
      toast("Workshop created (registration closed until you open it).");
      add.reset();
      await load();
    } catch (err) {
      box.textContent = err.message;
    }
  });
}

init().catch(() => {});

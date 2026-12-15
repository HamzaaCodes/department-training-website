import { initAdminPage, api, el, statusPill, formatDate } from "./core.js";
import { statusBadge, seatsText } from "../availability.js";
import { registrationDetailPath } from "../../../server/lib/admin-urls.mjs";

function stat(label, value, { tone = "", href } = {}) {
  const inner = [el("span", { class: "adm-stat__value", text: String(value ?? 0) }), el("span", { class: "adm-stat__label", text: label })];
  return href
    ? el("a", { class: `adm-stat ${tone}`, href }, ...inner)
    : el("div", { class: `adm-stat ${tone}` }, ...inner);
}

async function load() {
  await initAdminPage();
  const { stats } = await api("/api/admin-dashboard");
  const c = stats.counts;
  const list = "/admin/registrations/?status=";

  document.querySelector("[data-dash-stats]").replaceChildren(
    stat("Total applications", c.total, { href: "/admin/registrations/" }),
    stat("Pending review", c.pending, { tone: "adm-stat--pending", href: `${list}PENDING` }),
    stat("Approved", c.approved, { tone: "adm-stat--approved", href: `${list}APPROVED` }),
    stat("Waitlisted", c.waitlisted, { tone: "adm-stat--waitlisted", href: `${list}WAITLISTED` }),
    stat("Rejected", c.rejected, { tone: "adm-stat--rejected", href: `${list}REJECTED` }),
    stat("Cancelled", c.cancelled, { tone: "adm-stat--cancelled", href: `${list}CANCELLED` }),
    stat("Confirmed participants", stats.confirmed_participants, { tone: "adm-stat--strong" }),
    stat("Remaining seats", stats.remaining_seats),
    stat("Fully booked workshops", stats.fully_booked_workshops)
  );

  const alerts = [];
  if (c.pending > 0) alerts.push(el("a", { class: "adm-alert-chip", href: `${list}PENDING`, text: `${c.pending} application(s) awaiting review` }));
  if (stats.pending_drafts > 0) alerts.push(el("span", { class: "adm-alert-chip adm-alert-chip--warn", text: `${stats.pending_drafts} prepared email(s) not yet sent (open the registration to send)` }));
  if (stats.failed_emails > 0) alerts.push(el("span", { class: "adm-alert-chip adm-alert-chip--error", text: `${stats.failed_emails} email(s) failed to deliver; retry from the registration page` }));
  document.querySelector("[data-dash-alerts]").replaceChildren(...alerts);

  document.querySelector("[data-dash-workshops]").replaceChildren(
    el(
      "ul",
      { class: "adm-capacity" },
      ...stats.workshops.map((w) => {
        const pct = w.capacity ? Math.min(100, Math.round((w.approved / w.capacity) * 100)) : 100;
        return el(
          "li",
          { class: "adm-capacity__item" },
          el("div", { class: "adm-capacity__top" }, el("strong", { text: w.name }), statusBadge(w.status)),
          el("div", { class: "meter" }, el("span", { class: "meter__fill", style: `width:${pct}%` })),
          el("p", { class: "adm-muted" }, `${w.approved} / ${w.capacity} approved · ${seatsText(w)}`)
        );
      })
    )
  );

  const recent = stats.recent || [];
  document.querySelector("[data-dash-recent]").replaceChildren(
    recent.length
      ? el(
          "ul",
          { class: "adm-recent" },
          ...recent.map((r) =>
            el(
              "li",
              {},
              el("a", { href: registrationDetailPath(r.id), class: "adm-recent__link" }, el("strong", { text: r.full_name }), el("span", { class: "adm-muted", text: `${r.application_reference} · ${r.workshop_name}` })),
              el("span", { class: "adm-recent__meta" }, statusPill(r.status), el("small", { text: formatDate(r.submitted_at) }))
            )
          )
        )
      : el("p", { class: "adm-muted", text: "No applications yet." })
  );
}

load().catch(() => {});

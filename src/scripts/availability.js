/**
 * Live workshop availability: fetch + render. Data comes from the database
 * via /api/get-workshop-availability (aggregate figures only).
 * DOM is built with textContent only (no HTML injection).
 */

export const STATUS_INFO = {
  OPEN: { label: "Open", tone: "open" },
  LIMITED_SEATS: { label: "Limited seats", tone: "limited" },
  FULL: { label: "Full", tone: "full" },
  CLOSED: { label: "Closed", tone: "closed" },
};

export async function fetchAvailability() {
  const res = await fetch("/api/get-workshop-availability", { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Availability request failed (${res.status})`);
  const data = await res.json();
  if (!data.ok) throw new Error("Availability unavailable");
  return data;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "style") node.style.cssText = v; // CSSOM: allowed under a strict CSP
    else if (k.startsWith("data-") || k.startsWith("aria-") || ["role", "id", "type", "name", "value", "for", "href", "hidden", "disabled", "title", "colspan", "scope", "rel", "target", "placeholder", "min", "max", "step", "maxlength", "rows", "autocomplete", "inputmode", "required"].includes(k)) {
      node.setAttribute(k, v === true ? "" : String(v));
    } else node[k] = v;
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function seatsText(w) {
  if (w.status === "CLOSED") return "Registration closed";
  if (w.status === "FULL") return "Full";
  return `${w.remaining} ${w.remaining === 1 ? "seat" : "seats"} available`;
}

export function statusBadge(status) {
  const info = STATUS_INFO[status] || STATUS_INFO.CLOSED;
  return el("span", { class: `status-pill status-pill--${info.tone}`, text: info.label });
}

export function renderAvailabilityCards(list, workshops) {
  list.replaceChildren(
    ...workshops.map((w) => {
      const pct = w.capacity > 0 ? Math.min(100, Math.round((w.approved / w.capacity) * 100)) : 100;
      const tone = (STATUS_INFO[w.status] || STATUS_INFO.CLOSED).tone;
      return el(
        "li",
        { class: `avail-card avail-card--${tone}` },
        el("div", { class: "avail-card__top" }, el("h3", { class: "avail-card__name", text: w.name }), statusBadge(w.status)),
        w.description ? el("p", { class: "avail-card__desc", text: w.description }) : null,
        el(
          "div",
          {
            class: "meter",
            role: "meter",
            "aria-valuemin": 0,
            "aria-valuemax": w.capacity,
            "aria-valuenow": w.approved,
            "aria-label": `${w.approved} of ${w.capacity} seats approved`,
          },
          el("span", { class: "meter__fill", style: `width:${pct}%` })
        ),
        el(
          "p",
          { class: "avail-card__figures" },
          el("span", { class: "avail-card__count" }, el("strong", { text: `${w.approved} / ${w.capacity}` }), " approved"),
          el("span", { class: "avail-card__seats", text: seatsText(w) })
        )
      );
    })
  );
}

/** Wire up every [data-availability] block on the page. Returns the data. */
export async function initAvailabilityBlocks({ onData } = {}) {
  const blocks = document.querySelectorAll("[data-availability]");
  async function refresh() {
    try {
      const data = await fetchAvailability();
      blocks.forEach((block) => {
        const list = block.querySelector("[data-availability-list]");
        const meta = block.querySelector("[data-availability-updated]");
        if (list) renderAvailabilityCards(list, data.workshops);
        if (meta) {
          const time = new Date(data.generated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          meta.textContent = `Updated ${time}. Figures refresh automatically.`;
        }
      });
      onData?.(data);
      return data;
    } catch {
      blocks.forEach((block) => {
        const meta = block.querySelector("[data-availability-updated]");
        if (meta) meta.textContent = "Live availability is temporarily unavailable. Please try again shortly.";
        const list = block.querySelector("[data-availability-list]");
        list?.querySelectorAll(".avail-card--loading").forEach((n) => n.remove());
      });
      return null;
    }
  }
  const data = await refresh();
  // Keep figures fresh while the page is visible (approvals/cancellations).
  setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, 30000);
  return { data, refresh };
}

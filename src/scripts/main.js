/* Minimal client-side behaviour: nav, notices, lightbox, YouTube, reveal. */

const header = document.querySelector("[data-header]");
const navToggle = document.querySelector("[data-nav-toggle]");
const nav = document.querySelector("[data-nav]");
const desktopQuery = window.matchMedia("(min-width: 1024px)");

/* ---------- Header background on scroll ---------- */
function onScroll() {
  header?.classList.toggle("is-scrolled", window.scrollY > 24);
}
onScroll();
window.addEventListener("scroll", onScroll, { passive: true });

/* ---------- Mobile navigation ---------- */
function setNav(open) {
  if (!header || !navToggle) return;
  header.classList.toggle("is-open", open);
  navToggle.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("nav-open", open);
}

navToggle?.addEventListener("click", () => {
  setNav(navToggle.getAttribute("aria-expanded") !== "true");
});

nav?.addEventListener("click", (e) => {
  if (e.target.closest("a")) setNav(false);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && header?.classList.contains("is-open")) {
    setNav(false);
    navToggle?.focus();
  }
});

desktopQuery.addEventListener("change", (e) => {
  if (e.matches) setNav(false);
});

/* ---------- Toast for links that are not configured yet ---------- */
const toast = document.querySelector("[data-toast]");
const toastText = document.querySelector("[data-toast-text]");
let toastTimer;

function showToast(message) {
  if (!toast || !toastText) return;
  toastText.textContent = message;
  toast.hidden = false;
  requestAnimationFrame(() => toast.classList.add("is-visible"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 7000);
}

function hideToast() {
  if (!toast) return;
  toast.classList.remove("is-visible");
  setTimeout(() => {
    if (!toast.classList.contains("is-visible")) toast.hidden = true;
  }, 400);
}

document.querySelector("[data-toast-close]")?.addEventListener("click", hideToast);

document.addEventListener("click", (e) => {
  const link = e.target.closest("[data-pending]");
  if (!link) return;
  e.preventDefault();
  showToast(link.getAttribute("data-pending"));
});

/* ---------- Gallery lightbox ---------- */
const lightbox = document.querySelector("[data-lightbox]");
const galleryButtons = Array.from(document.querySelectorAll("[data-lightbox-index]"));

if (lightbox && galleryButtons.length && typeof lightbox.showModal === "function") {
  const img = lightbox.querySelector("[data-lightbox-img]");
  const caption = lightbox.querySelector("[data-lightbox-caption]");
  const counter = lightbox.querySelector("[data-lightbox-counter]");
  const prev = lightbox.querySelector("[data-lightbox-prev]");
  const next = lightbox.querySelector("[data-lightbox-next]");
  let current = 0;
  let opener = null;

  const show = (index) => {
    current = (index + galleryButtons.length) % galleryButtons.length;
    const btn = galleryButtons[current];
    img.src = btn.dataset.src;
    img.alt = btn.dataset.alt || "";
    caption.textContent = btn.dataset.caption || "";
    counter.textContent = `${current + 1} / ${galleryButtons.length}`;
  };

  const single = galleryButtons.length < 2;
  prev.hidden = single;
  next.hidden = single;

  galleryButtons.forEach((btn, i) => {
    btn.addEventListener("click", () => {
      opener = btn;
      show(i);
      lightbox.showModal();
      document.body.style.overflow = "hidden";
    });
  });

  prev.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => show(current + 1));
  lightbox.querySelector("[data-lightbox-close]").addEventListener("click", () => lightbox.close());

  // Click on the dark background closes the viewer
  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox || e.target.classList.contains("lightbox__figure")) lightbox.close();
  });

  lightbox.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") show(current - 1);
    if (e.key === "ArrowRight") show(current + 1);
  });

  // Basic swipe support on touch screens
  let touchX = null;
  lightbox.addEventListener("touchstart", (e) => (touchX = e.touches[0].clientX), { passive: true });
  lightbox.addEventListener(
    "touchend",
    (e) => {
      if (touchX === null) return;
      const dx = e.changedTouches[0].clientX - touchX;
      if (Math.abs(dx) > 50) show(current + (dx < 0 ? 1 : -1));
      touchX = null;
    },
    { passive: true }
  );

  lightbox.addEventListener("close", () => {
    document.body.style.overflow = "";
    opener?.focus();
  });
}

/* ---------- YouTube: load the player only when clicked ---------- */
document.querySelectorAll("[data-youtube]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(btn.dataset.youtube)}?autoplay=1&rel=0`;
    iframe.title = btn.dataset.title || "Video";
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
    iframe.allowFullscreen = true;
    btn.replaceWith(iframe);
    iframe.focus();
  });
});

/* ---------- Reveal-on-scroll ---------- */
const revealEls = document.querySelectorAll(".reveal");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

if (!("IntersectionObserver" in window) || reduceMotion) {
  revealEls.forEach((el) => el.classList.add("is-visible"));
} else {
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          io.unobserve(entry.target);
        }
      });
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
  );
  revealEls.forEach((el) => io.observe(el));
}

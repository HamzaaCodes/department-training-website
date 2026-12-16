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

/* ---------- Register: "Registration will open soon." dialog ---------- */
const registerDialog = document.querySelector("[data-register-dialog]");
if (registerDialog) {
  let opener = null;
  const supportsModal = typeof registerDialog.showModal === "function";

  const openDialog = (btn) => {
    opener = btn;
    if (header?.classList.contains("is-open")) setNav(false);
    if (supportsModal) registerDialog.showModal();
    else registerDialog.setAttribute("open", "");
    document.body.classList.add("dialog-open");
    registerDialog.querySelector(".register-dialog__close")?.focus();
  };
  const closeDialog = () => {
    if (supportsModal && registerDialog.open) registerDialog.close();
    else {
      registerDialog.removeAttribute("open");
      onClosed();
    }
  };
  const onClosed = () => {
    document.body.classList.remove("dialog-open");
    opener?.focus();
    opener = null;
  };

  document.querySelectorAll('[data-register="pending"]').forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      openDialog(btn);
    });
  });
  registerDialog.querySelectorAll("[data-register-close]").forEach((btn) => btn.addEventListener("click", closeDialog));
  // Native <dialog> closes on Escape and fires "close"; the fallback needs a key handler.
  registerDialog.addEventListener("close", onClosed);
  registerDialog.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !supportsModal) closeDialog();
  });
  // Click on the dimmed backdrop (outside the panel) closes the message.
  registerDialog.addEventListener("click", (e) => {
    if (e.target === registerDialog) closeDialog();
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

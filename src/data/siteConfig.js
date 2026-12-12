/**
 * ============================================================================
 *  SITE CONFIGURATION: edit this ONE file to update the whole website.
 * ============================================================================
 *
 *  • Text in [SQUARE BRACKETS] is a placeholder. Replace it with real details.
 *  • Anything marked `isPlaceholder: true` / `isSample: true` shows a visible
 *    "Sample" label on the website. Set it to `false` once the content is real.
 *  • Image paths starting with "/" point to files in the `public/` folder.
 *    Example: "/images/programs/cataract.jpg" → public/images/programs/cataract.jpg
 *  • After editing, run `npm run build` (or just push to GitHub if Netlify is
 *    connected) and the site will rebuild automatically.
 * ============================================================================
 */

/* ----------------------------------------------------------------------------
 * 1. REGISTRATION LINKS
 * ------------------------------------------------------------------------- */

// Main Google Form link. Replace REPLACE_WITH_FORM_ID with your real form link.
// While it contains "REPLACE_WITH", Register buttons show a friendly
// "registration opening soon" message instead of opening a broken page.
const GOOGLE_FORM_URL =
  "https://docs.google.com/forms/d/e/REPLACE_WITH_FORM_ID/viewform";

export const registration = {
  googleFormUrl: GOOGLE_FORM_URL,
  // General registration URL used by every "Register Now" button that is not
  // tied to a specific program. Usually the same as the Google Form.
  generalUrl: GOOGLE_FORM_URL,
  // Message shown when a registration link has not been configured yet.
  notConfiguredMessage:
    "Online registration will open soon. Please contact the department for details in the meantime.",
};

/* ----------------------------------------------------------------------------
 * 2. SITE & DEPARTMENT DETAILS
 * ------------------------------------------------------------------------- */

export const site = {
  // Final public address of the website (no trailing slash). Used for SEO,
  // the sitemap and social-media previews. Update after Netlify gives you a URL
  // or after connecting your own domain.
  url: "https://your-site-name.netlify.app",

  departmentName: "Department of Ophthalmology", // ← replace with official name
  shortName: "Ophthalmology Training", // ← short name shown next to the logo
  institutionName: "[Hospital / Institution Name]",

  // Logo: put your file in public/images/ and update the path.
  logo: "/images/logo.svg",
  logoAlt: "Department logo",

  // SEO
  seoTitle: "Hands-On Ophthalmology Training Programs & Workshops",
  seoDescription:
    "Structured, supervised, in-person practical training programs and wet-lab workshops in ophthalmic surgery. View programs, fees, dates and register online.",
  ogImage: "/images/og-image.jpg", // 1200×630 image for social sharing
  locale: "en_PK",
  twitterHandle: "", // e.g. "@yourdepartment" (leave empty if none)
};

/* ----------------------------------------------------------------------------
 * 3. HERO (TOP BANNER)
 * ------------------------------------------------------------------------- */

export const hero = {
  // Background image: replace with a real wet-lab / surgical training photo
  // (landscape, at least 1920×1080, compressed JPG or WebP under ~300 KB).
  backgroundImage: "/images/hero-placeholder.svg",
  backgroundAlt: "Ophthalmic surgical training wet-lab with operating microscope",
  eyebrow: "In-Person Training · Workshops · Wet-Lab",
  // Heading reads "<departmentName> Training Programs"
  subtitle: "Hands-On Practical Training for Clinical Excellence",
  supportingText:
    "Enhance your clinical knowledge and practical skills through structured, supervised, in-person training programs.",
  ctaLabel: "Register Now",
  secondaryCtaLabel: "View Programs",
};

/* ----------------------------------------------------------------------------
 * 4. ABOUT THE DEPARTMENT
 * ------------------------------------------------------------------------- */

export const about = {
  heading: "About the Department",
  intro:
    "[Write a short introduction to your department here: its history, its clinical services, and its role in training doctors. Two or three sentences work best.]",
  body:
    "Our training programs are held in person at the department. Every session is practical, supervised, and built around developing real clinical and surgical skills in a structured setting.",
  image: "/images/about-placeholder.svg",
  imageAlt: "Training facility at the department",
  highlights: [
    {
      icon: "target",
      title: "Training Objectives",
      text: "[Describe the main goals of your training programs, e.g. building safe, confident surgical technique through guided practice.]",
    },
    {
      icon: "users",
      title: "Experienced Faculty",
      text: "[Describe your teaching faculty in general terms. Add names and qualifications only once confirmed.]",
    },
    {
      icon: "hand",
      title: "Hands-On Learning",
      text: "Participants practise techniques themselves under direct supervision, not just observing.",
    },
    {
      icon: "building",
      title: "Available Facilities",
      text: "[List the facilities available, e.g. wet-lab stations, operating microscopes, simulation models.]",
    },
  ],
};

/* ----------------------------------------------------------------------------
 * 5. TRAINING PROGRAMS
 * ----------------------------------------------------------------------------
 *  • fee: a number (e.g. 25000) or null to show "To be announced".
 *  • registrationUrl: optional program-specific form. Leave "" to use the
 *    general registration URL above.
 *  • isPlaceholder: true shows a "Sample details" label on the card.
 * ------------------------------------------------------------------------- */

export const currency = "PKR";

export const programs = [
  {
    id: "cataract-surgery",
    title: "Cataract Surgery Training",
    description:
      "Supervised practical training covering the core steps of cataract surgery, with guided practice on wet-lab models.",
    duration: "2 days",
    fee: 25000,
    dates: ["Dates to be announced"],
    image: "/images/programs/cataract-placeholder.svg",
    imageAlt: "Cataract surgery training on a wet-lab model",
    registrationUrl: "",
    isPlaceholder: true,
  },
  {
    id: "corneal-suturing",
    title: "Corneal Suturing Techniques",
    description:
      "Hands-on sessions focused on corneal suturing principles, instrument handling and knot-tying under the microscope.",
    duration: "1 day",
    fee: 15000,
    dates: ["Dates to be announced"],
    image: "/images/programs/corneal-placeholder.svg",
    imageAlt: "Corneal suturing practice under an operating microscope",
    registrationUrl: "",
    isPlaceholder: true,
  },
  {
    id: "vitreoretinal-surgery",
    title: "Vitreoretinal Surgery",
    description:
      "An introduction to vitreoretinal surgical techniques through structured demonstrations and supervised practice.",
    duration: "2 days",
    fee: 30000,
    dates: ["Dates to be announced"],
    image: "/images/programs/vitreoretinal-placeholder.svg",
    imageAlt: "Vitreoretinal surgery training setup",
    registrationUrl: "",
    isPlaceholder: true,
  },
  {
    id: "glaucoma-surgery",
    title: "Glaucoma Surgery",
    description:
      "Practical training in commonly performed glaucoma procedures, emphasising technique and safe surgical steps.",
    duration: "1 day",
    fee: 20000,
    dates: ["Dates to be announced"],
    image: "/images/programs/glaucoma-placeholder.svg",
    imageAlt: "Glaucoma surgery practical training",
    registrationUrl: "",
    isPlaceholder: true,
  },
];

/* ----------------------------------------------------------------------------
 * 6. WHY CHOOSE OUR TRAINING
 * ------------------------------------------------------------------------- */

export const whyChoose = {
  heading: "Why Choose Our Training",
  intro:
    "Practical, focused training designed around what participants actually need to do in clinical practice.",
  items: [
    { icon: "hand", title: "Hands-On Practical Experience", text: "Most of the time is spent practising techniques yourself, not watching." },
    { icon: "shield", title: "Supervised Training", text: "Faculty guide and correct technique throughout each practical session." },
    { icon: "layers", title: "Structured Learning", text: "Each program follows a clear, step-by-step sequence from fundamentals to practice." },
    { icon: "users", title: "Experienced Instructors", text: "Training is led by clinicians from the department's teaching faculty." },
    { icon: "target", title: "Practical Skill Development", text: "Sessions focus on skills that transfer directly into clinical work." },
    { icon: "building", title: "Department-Based Facilities", text: "Training takes place in person, using the department's own facilities." },
  ],
};

/* ----------------------------------------------------------------------------
 * 7. GALLERY (PHOTOS & VIDEOS)
 * ----------------------------------------------------------------------------
 *  Images: put files in public/images/gallery/ and list them here.
 *  Videos: either
 *    • a self-hosted MP4 in public/videos/  → { type: "video", src: "/videos/promo.mp4", poster: "..." }
 *    • a YouTube video                       → { type: "youtube", youtubeId: "VIDEO_ID", poster: "" }
 *  Keep self-hosted videos short and compressed (under ~20 MB). YouTube is
 *  usually better for longer videos.
 * ------------------------------------------------------------------------- */

export const gallery = {
  heading: "Gallery",
  intro: "A look at our training facilities and sessions.",
  items: [
    { type: "image", src: "/images/gallery/gallery-1.svg", alt: "Wet-lab training stations", caption: "Wet-lab training stations", isPlaceholder: true },
    { type: "image", src: "/images/gallery/gallery-2.svg", alt: "Participant practising under an operating microscope", caption: "Practice under the microscope", isPlaceholder: true },
    { type: "image", src: "/images/gallery/gallery-3.svg", alt: "Faculty supervising a practical session", caption: "Supervised practical session", isPlaceholder: true },
    { type: "image", src: "/images/gallery/gallery-4.svg", alt: "Surgical instruments prepared for training", caption: "Instrument preparation", isPlaceholder: true },
    { type: "image", src: "/images/gallery/gallery-5.svg", alt: "Group demonstration in the training room", caption: "Group demonstration", isPlaceholder: true },
    { type: "image", src: "/images/gallery/gallery-6.svg", alt: "Department training facility", caption: "Training facility", isPlaceholder: true },
    // Video placeholder: add a `src` (MP4) or change to type "youtube" with a youtubeId.
    { type: "video", src: "", poster: "/images/gallery/video-poster-placeholder.svg", alt: "Promotional video of the training programs", caption: "Promotional video (coming soon)", isPlaceholder: true },
  ],
};

/* ----------------------------------------------------------------------------
 * 8. REGISTRATION PROCESS
 * ------------------------------------------------------------------------- */

export const registrationSteps = {
  heading: "How to Register",
  intro: "Registration takes a few minutes. Follow these four steps.",
  steps: [
    { title: "Select your training program", text: "Browse the programs above and choose the one that fits your training needs." },
    { title: "Complete the registration form", text: "Fill in the online registration form with your personal and professional details." },
    { title: "Pay the registration fee", text: "Transfer the applicable fee using one of the payment methods listed below." },
    { title: "Receive confirmation", text: "The department will verify your payment and confirm your place by phone or email." },
  ],
  note:
    "Registration is subject to payment verification and confirmation by the department. Seats may be limited.",
};

/* ----------------------------------------------------------------------------
 * 9. FEES & PAYMENT
 * ----------------------------------------------------------------------------
 *  NEVER put passwords, PINs or card numbers here. Only share the details a
 *  payer needs to send money (account title, account number / IBAN).
 * ------------------------------------------------------------------------- */

export const payment = {
  heading: "Fees & Payment",
  intro:
    "Fees are listed per program. Pay by bank transfer or mobile wallet, then submit your payment proof as instructed.",
  isPlaceholder: true, // set to false once real account details are entered
  methods: [
    {
      icon: "bank",
      title: "Bank Transfer",
      details: [
        { label: "Bank Name", value: "[Bank Name]" },
        { label: "Account Title", value: "[Account Title]" },
        { label: "Account Number", value: "[Account Number]" },
        { label: "IBAN", value: "[IBAN]" },
        { label: "Branch", value: "[Branch Name / Code]" },
      ],
    },
    {
      icon: "wallet",
      title: "JazzCash / Easypaisa",
      details: [
        { label: "Service", value: "[JazzCash / Easypaisa]" },
        { label: "Account Title", value: "[Account Title]" },
        { label: "Mobile Account No.", value: "[03XX-XXXXXXX]" },
      ],
    },
  ],
  referenceInstructions:
    "Use your full name and the program name as the payment reference (for example: “Ali Khan – Cataract Surgery Training”).",
  verificationInstructions:
    "After paying, upload or send a screenshot of the payment receipt as instructed in the registration form, or via WhatsApp/email. Your registration is confirmed only after the department verifies the payment.",
  safetyNote:
    "The department will never ask for your card number, PIN, OTP or online banking password.",
};

/* ----------------------------------------------------------------------------
 * 10. TESTIMONIALS
 * ----------------------------------------------------------------------------
 *  isSample: true shows a "Sample testimonial" label. Replace with genuine,
 *  permission-granted feedback from real participants before launch.
 *  photo: optional, e.g. "/images/testimonials/name.jpg" (square, ~200×200).
 * ------------------------------------------------------------------------- */

export const testimonials = {
  heading: "What Participants Say",
  intro: "Feedback from doctors who have attended our training programs.",
  items: [
    {
      name: "[Participant Name]",
      affiliation: "[Institution / City]",
      text: "[Sample testimonial: replace with genuine participant feedback. For example, what they found most useful about the hands-on sessions.]",
      photo: "",
      isSample: true,
    },
    {
      name: "[Participant Name]",
      affiliation: "[Institution / Country]",
      text: "[Sample testimonial: replace with genuine participant feedback about the supervision, structure, or facilities.]",
      photo: "",
      isSample: true,
    },
    {
      name: "[Participant Name]",
      affiliation: "[Institution / City]",
      text: "[Sample testimonial: replace with genuine participant feedback describing how the training helped their clinical practice.]",
      photo: "",
      isSample: true,
    },
  ],
};

/* ----------------------------------------------------------------------------
 * 11. CONTACT
 * ----------------------------------------------------------------------------
 *  whatsappNumber: international format, digits only, no "+" or spaces,
 *    e.g. "923001234567". Leave "" until confirmed.
 *  mapEmbedUrl: Google Maps → Share → Embed a map → copy the src="..." URL.
 *  mapLink: Google Maps → Share → Copy link.
 * ------------------------------------------------------------------------- */

export const contact = {
  heading: "Contact Us",
  intro: "Questions about a program, dates or registration? Get in touch with the department.",
  address: "[Street Address, City, Province, Country]",
  phone: "", // e.g. "+92 300 1234567"
  email: "", // e.g. "training@yourhospital.org"
  whatsappNumber: "", // e.g. "923001234567"
  whatsappMessage: "Hello, I would like to know more about your training programs.",
  officeHours: "[e.g. Monday – Friday, 9:00 AM – 3:00 PM]",
  mapEmbedUrl: "",
  mapLink: "",
};

/* Social links: leave "" to hide an icon. */
export const social = {
  facebook: "",
  instagram: "",
  youtube: "",
  linkedin: "",
  x: "",
};

/* ----------------------------------------------------------------------------
 * 12. NAVIGATION (usually no need to edit)
 * ------------------------------------------------------------------------- */

export const navigation = [
  { label: "Home", href: "/#top" },
  { label: "About", href: "/#about" },
  { label: "Training Programs", href: "/#programs" },
  { label: "Gallery", href: "/#gallery" },
  { label: "Testimonials", href: "/#testimonials" },
  { label: "Contact", href: "/#contact" },
];

/* ============================================================================
 *  HELPERS (no need to edit below this line)
 * ========================================================================= */

/** True if a value is empty or still contains placeholder text. */
export function isPlaceholderValue(value) {
  if (!value || typeof value !== "string") return true;
  const v = value.trim();
  return v === "" || v.includes("REPLACE_WITH") || /^\[.*\]$/.test(v) || v.startsWith("[");
}

/** True if a URL looks real and usable. */
export function isConfiguredUrl(url) {
  return !isPlaceholderValue(url) && /^https?:\/\//i.test(url.trim());
}

/** Registration URL for a program (falls back to the general URL). */
export function getRegistrationUrl(program) {
  if (program && isConfiguredUrl(program.registrationUrl)) return program.registrationUrl;
  if (isConfiguredUrl(registration.generalUrl)) return registration.generalUrl;
  if (isConfiguredUrl(registration.googleFormUrl)) return registration.googleFormUrl;
  return "";
}

/** Format a fee using the configured currency. */
export function formatFee(fee) {
  if (fee === null || fee === undefined || fee === "") return "To be announced";
  if (typeof fee === "number") return `${currency} ${fee.toLocaleString("en-US")}`;
  return String(fee);
}

/** WhatsApp click-to-chat link, or "" if not configured. */
export function getWhatsAppUrl() {
  const digits = (contact.whatsappNumber || "").replace(/\D/g, "");
  if (digits.length < 8) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(contact.whatsappMessage || "")}`;
}

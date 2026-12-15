/**
 * ============================================================================
 *  SITE CONFIGURATION: edit this ONE file to update the whole website.
 * ============================================================================
 *
 *  • Text in [SQUARE BRACKETS] is a placeholder. Replace it with real details.
 *  • Empty strings ("") hide the related item (phone, WhatsApp, social links…).
 *  • Image paths starting with "/" point to files in the `public/` folder.
 *    Example: "/images/programs/cataract-surgery-training.webp"
 *             → public/images/programs/cataract-surgery-training.webp
 *  • Photographs currently used are licensed stock images (see
 *    src/data/imageCredits.js and IMAGE_CREDITS.md). They do NOT show the
 *    department. Replace them with the department's own photos when available
 *    and update the credits file accordingly.
 *  • After editing, run `npm run build` (or push to GitHub if Netlify is
 *    connected) and the site will rebuild automatically.
 * ============================================================================
 */

/* ----------------------------------------------------------------------------
 * 1. WORKSHOP REGISTRATION: the ONE registration journey on this website
 * ----------------------------------------------------------------------------
 *  Every registration button and link (header, hero, "How to Register",
 *  homepage section, footer) goes to `url` with the label `label`.
 *  Workshops, capacities and open/closed status are managed in the database
 *  from the admin dashboard (/admin/workshops), NOT here.
 *  The old Google Form registration was removed; /register redirects here
 *  (netlify.toml).
 * ------------------------------------------------------------------------- */

export const workshopRegistration = {
  url: "/registration/",
  label: "Workshop Registration", // exact label used by every registration link
  heading: "Workshop Registration",
  intro:
    "Apply online for our hands-on wet lab workshops. Seat availability is shown live, and every application is reviewed and confirmed by the department.",
};

/* ----------------------------------------------------------------------------
 * 2. SITE & DEPARTMENT DETAILS
 * ------------------------------------------------------------------------- */

export const site = {
  // Final public address of the website (no trailing slash). Used for the
  // canonical URL, sitemap, robots.txt and social previews. Update it after
  // Netlify assigns a URL or after connecting a custom domain.
  url: "https://ophthalmicwetlabnmc.netlify.app",

  name: "Ophthalmic Wet Lab", // website name
  departmentName: "Department of Ophthalmology",
  institutionName: "Nishtar Hospital, Multan",
  city: "Multan",
  region: "Punjab",
  country: "Pakistan",
  countryCode: "PK",

  // Header / footer brand lines
  shortName: "Ophthalmic Wet Lab",
  brandSub: "Nishtar Hospital, Multan",

  logo: "/images/logo.svg",
  logoAlt: "Ophthalmic Wet Lab logo",

  // SEO
  seoTitle: "Ophthalmic Wet Lab | Department of Ophthalmology, Nishtar Hospital Multan",
  seoDescription:
    "Explore ophthalmic surgical training and wetlab education at the Department of Ophthalmology, Nishtar Hospital, Multan.",
  ogImage: "/images/og-image.jpg", // 1200×630 image for social sharing
  locale: "en_PK",
  twitterHandle: "", // e.g. "@yourdepartment" (leave empty if none)
};

/* ----------------------------------------------------------------------------
 * 3. HERO (TOP BANNER)
 * ------------------------------------------------------------------------- */

export const hero = {
  backgroundImage: "/images/hero-cataract-surgery.webp", // desktop (1920×1080)
  backgroundImageMobile: "/images/hero-cataract-surgery-sm.webp", // portrait crop for phones
  backgroundAlt:
    "Ophthalmic surgeon at an operating microscope during cataract surgery, with a phacoemulsification system and monitor",
  siteHeading: "Ophthalmic Wet Lab",
  supportingHeading: ["Department of Ophthalmology", "Nishtar Hospital, Multan"],
  headline: "Hands-On Ophthalmic Surgical Training",
  supportingText:
    "Evidence-based, competency-driven surgical training in a safe and supervised learning environment.",
  secondaryCtaLabel: "Explore Our Department",
  secondaryCtaHref: "#about",
  facts: [
    { icon: "hand", text: "Hands-on wetlab practice" },
    { icon: "shield", text: "Supervised training" },
    { icon: "checkCircle", text: "Faculty feedback & assessment" },
  ],
};

/* ----------------------------------------------------------------------------
 * 4. ABOUT THE DEPARTMENT (official text, do not add unsupported claims)
 * ------------------------------------------------------------------------- */

export const about = {
  heading: "About the Department",
  paragraphs: [
    "The Department of Ophthalmology at Nishtar Hospital, Multan, provides comprehensive eye care across cornea, glaucoma, retina, neuro-ophthalmology, pediatric ophthalmology, and refractive surgery. It is also a training centre for ophthalmology residents, combining clinical service with structured teaching and research. Our wetlab and workshops give doctors hands-on, supervised practice in surgical skills, including phacoemulsification.",
  ],
  image: "/images/about-surgical-microscope.webp",
  imageAlt: "An ophthalmic surgeon looking through a surgical microscope during eye surgery",
  // Short highlights drawn directly from the official text above.
  highlights: [
    { icon: "eye", title: "Comprehensive Eye Care", text: "Clinical services across the major ophthalmic subspecialties." },
    { icon: "users", title: "Residency Training Centre", text: "Clinical service combined with structured teaching and research." },
    { icon: "microscope", title: "Wetlab & Workshops", text: "Hands-on, supervised practice in surgical skills, including phacoemulsification." },
  ],
};

/* ----------------------------------------------------------------------------
 * 5. OUR AREAS OF EXPERTISE (departmental specialties, NOT paid programs)
 * ------------------------------------------------------------------------- */

export const expertise = {
  heading: "Our Areas of Expertise",
  intro: "The department's clinical work spans five core ophthalmic specialties.",
  items: [
    {
      id: "cornea",
      title: "Cornea",
      text: "Assessment and management of conditions affecting the cornea, the clear front window of the eye.",
      image: "/images/expertise/cornea.webp",
      imageAlt: "Close-up of a human eye following corneal transplant surgery, showing fine sutures",
    },
    {
      id: "cataract",
      title: "Cataract",
      text: "Diagnosis and surgical care of cataract, the clouding of the eye's natural lens, and the focus of our wetlab training.",
      image: "/images/expertise/cataract.webp",
      imageAlt: "Close-up of a human eye with a cloudy lens caused by cataract",
    },
    {
      id: "glaucoma",
      title: "Glaucoma",
      text: "Detection, monitoring and management of glaucoma, a group of conditions that can damage the optic nerve.",
      image: "/images/expertise/glaucoma.webp",
      imageAlt: "An eye doctor examining a patient at a slit lamp",
    },
    {
      id: "vitreoretina",
      title: "Vitreoretina",
      text: "Care for disorders of the retina and vitreous, the light-sensitive tissue and gel at the back of the eye.",
      image: "/images/expertise/vitreoretina.webp",
      imageAlt: "Wide-field photograph of the retina showing the optic disc and blood vessels",
    },
    {
      id: "pediatric",
      title: "Pediatric Ophthalmology",
      text: "Eye care for infants and children, addressing conditions that affect visual development in early life.",
      image: "/images/expertise/pediatric.webp",
      imageAlt: "A phoropter, an instrument used to measure refraction during eye examinations",
    },
  ],
};

/* ----------------------------------------------------------------------------
 * 6. HEAD OF DEPARTMENT'S WELCOME MESSAGE (official text, keep exact)
 * ----------------------------------------------------------------------------
 *  photo: leave "" unless an AUTHENTIC photograph of the Head of Department is
 *  supplied by the department (e.g. "/images/hod.webp", portrait, ~600×750).
 *  Never use a stock photo here.
 * ------------------------------------------------------------------------- */

export const hodMessage = {
  heading: "Welcome to the Ophthalmic Wetlab",
  subtitle: "Department of Ophthalmology, Nishtar Hospital, Multan",
  paragraphs: [
    "The Department of Ophthalmology is committed to evidence-based and competency-driven surgical training. Our wetlab is central to that mission, giving residents a safe and supervised environment to master ophthalmic surgery before they operate on patients. Safe surgery begins with deliberate practice and we will continue to invest in the facilities and mentorship that make it possible.",
    "Each session includes faculty feedback, progressive assessment and objective evaluation of performance which shortens the learning curve and strengthens patient safety.",
    "I encourage every trainee to treat each wetlab session with the seriousness of a real operation and to seek feedback openly.",
  ],
  name: "Professor Dr Muhammad Rashad Qamar Rao",
  role: "Head of Department",
  department: "Department of Ophthalmology",
  institution: "Nishtar Hospital, Multan",
  photo: "",
};

/* ----------------------------------------------------------------------------
 * 7. TRAINING PROGRAM(S)
 * ----------------------------------------------------------------------------
 *  • fee: a number (e.g. 3000) or null to show "To be announced". The fee
 *    applies to THIS programme only (not to the wet lab workshops).
 *  • enquiryNote: shown instead of a registration button. Online
 *    registration on this website is for the wet lab workshops only.
 *  • duration / dates: OPTIONAL. Only add them once officially confirmed.
 * ------------------------------------------------------------------------- */

export const currency = "PKR";

export const programsSection = {
  heading: "Available Training Program",
  intro: "In-person, hands-on surgical training held in the department's wetlab.",
};

export const programs = [
  {
    id: "cataract-surgery",
    title: "Cataract Surgery Training",
    description:
      "Develop practical ophthalmic surgical skills through structured, supervised cataract surgery training in our wetlab environment.",
    fee: 3000,
    image: "/images/programs/cataract-surgery-training.webp",
    imageAlt: "Surgeon viewing a magnified cataract procedure on the operating microscope's monitor",
    feeNote: "This fee applies to the Cataract Surgery Training only.",
    enquiryNote: "For enquiries about this programme, please contact the department.",
  },
];

/* ----------------------------------------------------------------------------
 * 8. OUR TRAINING APPROACH (taken from the Head of Department's message)
 * ------------------------------------------------------------------------- */

export const whyChoose = {
  heading: "Our Training Approach",
  intro: "Evidence-based and competency-driven, so that trainees master surgical skills before operating on patients.",
  items: [
    { icon: "shield", title: "Safe & Supervised", text: "Practise ophthalmic surgery in a safe, supervised wetlab environment." },
    { icon: "target", title: "Deliberate Practice", text: "Safe surgery begins with deliberate practice." },
    { icon: "users", title: "Faculty Feedback", text: "Every session includes feedback from faculty." },
    { icon: "layers", title: "Progressive Assessment", text: "Skills are assessed progressively as trainees advance." },
    { icon: "checkCircle", title: "Objective Evaluation", text: "Performance is evaluated objectively to shorten the learning curve." },
    { icon: "eye", title: "Patient Safety First", text: "Training is designed to strengthen patient safety." },
  ],
};

/* ----------------------------------------------------------------------------
 * 9. GALLERY
 * ----------------------------------------------------------------------------
 *  Images: put files in public/images/gallery/ and list them here.
 *  Videos (optional):
 *    • self-hosted MP4 in public/videos/ → { type: "video", src: "/videos/x.mp4", poster: "...", alt: "..." }
 *    • YouTube                           → { type: "youtube", youtubeId: "VIDEO_ID", alt: "..." }
 *  The layout looks best with 3, 6 or 9 images.
 * ------------------------------------------------------------------------- */

export const gallery = {
  heading: "Gallery",
  intro: "Ophthalmic surgical training, microscopes and instruments.",
  note:
    "Representative photographs from licensed image libraries. They do not depict Nishtar Hospital, its staff or patients.",
  items: [
    { type: "image", src: "/images/gallery/wetlab.webp", alt: "Doctors practising microsurgery on models in a surgical skills training lab", caption: "Wetlab skills practice" },
    { type: "image", src: "/images/gallery/eyepieces.webp", alt: "Surgeon looking through the eyepieces of an ophthalmic operating microscope", caption: "Operating microscope" },
    { type: "image", src: "/images/gallery/teaching.webp", alt: "Surgeons observing an eye procedure performed under a microscope", caption: "Learning at the microscope" },
    { type: "image", src: "/images/gallery/instruments.webp", alt: "Sets of ophthalmic surgical instruments laid out in trays", caption: "Ophthalmic instruments" },
    { type: "image", src: "/images/gallery/surgeon-microscope.webp", alt: "Eye surgeon operating under a surgical microscope", caption: "Microsurgical technique" },
    { type: "image", src: "/images/gallery/instrument-prep.webp", alt: "Ophthalmic technician explaining surgical instruments to colleagues", caption: "Instrument preparation" },
    { type: "image", src: "/images/gallery/team.webp", alt: "Surgical team working with an ophthalmic microscope in theatre", caption: "Surgical team at work" },
    { type: "image", src: "/images/gallery/microscope-setup.webp", alt: "Ophthalmologist adjusting an operating microscope before surgery", caption: "Microscope set-up" },
    { type: "image", src: "/images/gallery/tray.webp", alt: "Surgeon and assistant with an instrument tray beside a surgical microscope", caption: "Supervised procedure" },
  ],
};

/* ----------------------------------------------------------------------------
 * 10. REGISTRATION PROCESS
 * ------------------------------------------------------------------------- */

export const registrationSteps = {
  heading: "How to Register",
  intro: "Applying for a wet lab workshop takes five steps.",
  steps: [
    { title: "Choose a workshop", text: "Review the workshops and their live seat availability." },
    { title: "Apply online", text: "Open Workshop Registration and complete the application with your CNIC and PMDC details." },
    { title: "Receive your reference", text: "An acknowledgement email with your application reference confirms that your application was received." },
    { title: "Departmental review", text: "Every application is reviewed manually by the department." },
    { title: "Confirmation", text: "Your seat is confirmed only after approval. You will receive a separate confirmation email." },
  ],
  note:
    "Submitting an application does not confirm a seat. Seats are confirmed only after approval by the department.",
  inPersonNote:
    "All training takes place in person in the department's wetlab. This website does not conduct online training.",
};

/* ----------------------------------------------------------------------------
 * 11. FEES & PAYMENT DETAILS
 * ----------------------------------------------------------------------------
 *  The Fees & Payment section stays HIDDEN while isPlaceholder is true, so no
 *  placeholder bank details are ever shown. Enter the official account details
 *  and set isPlaceholder to false to display the section.
 *  NEVER put passwords, PINs or card numbers here.
 * ------------------------------------------------------------------------- */

export const payment = {
  heading: "Fees & Payment",
  intro:
    "Pay the training fee using the official account details below, then submit your payment proof as instructed.",
  isPlaceholder: true,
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
  ],
  referenceInstructions:
    "Use your full name and the program name as the payment reference (for example: “Ali Khan – Cataract Surgery Training”).",
  verificationInstructions:
    "After paying, submit the payment receipt as instructed in the registration form or by email. Your registration is confirmed only after the department verifies the payment.",
  safetyNote:
    "The department will never ask for your card number, PIN, OTP or online banking password.",
};

/* ----------------------------------------------------------------------------
 * 12. TESTIMONIALS
 * ----------------------------------------------------------------------------
 *  The Head of Department's remarks are shown first as an official message.
 *  Add GENUINE, permission-granted trainee feedback to `items` only.
 *  photo: optional, e.g. "/images/testimonials/name.webp" (square, ~200×200).
 *  While `items` is empty, a tasteful placeholder card is shown instead.
 * ------------------------------------------------------------------------- */

export const testimonials = {
  heading: "What Our Trainees Say",
  intro: "Remarks from the Head of Department and feedback from trainees who have trained in our wetlab.",
  hodRemarks: {
    label: "Official Welcome Message",
    text: "I encourage every trainee to treat each wetlab session with the seriousness of a real operation and to seek feedback openly.",
  },
  placeholderText:
    "Trainee feedback will be published here once received from participants of the Cataract Surgery Training.",
  items: [
    // { name: "Dr Full Name", affiliation: "Institution, City", text: "Genuine feedback…", photo: "" },
  ],
};

/* ----------------------------------------------------------------------------
 * 13. CONTACT, TIMINGS & LOCATION
 * ----------------------------------------------------------------------------
 *  phone / whatsappNumber: leave "" until a verified number is confirmed.
 *    whatsappNumber uses international format, digits only, e.g. "923001234567".
 *  mapLink: the official Google Maps link (opens in a new tab).
 *  mapEmbedUrl: keyless Google Maps embed built from the place named by the
 *    official link above. To change it: Google Maps → Share → Embed a map →
 *    copy the src="…" URL.
 * ------------------------------------------------------------------------- */

export const contact = {
  heading: "Contact & Timings",
  intro: "Questions about the training program or registration? Contact the department.",
  email: "principal.nmc@nmu.edu.pk",
  phone: "",
  whatsappNumber: "",
  whatsappMessage: "Hello, I would like to know more about the Cataract Surgery Training.",
  // Location label as given by the official Google Maps link
  locationName: "Ophthalmology Department (Ward 15)",
  locationLines: ["Nishtar Hospital, Gillani Colony", "Multan, Punjab, Pakistan"],
  mapLink: "https://maps.app.goo.gl/Dow1kPFoeJSWFVhD7?g_st=aw",
  mapEmbedUrl:
    "https://www.google.com/maps/embed?origin=mfe&pb=!1m2!2m1!1sOphthalmology+Department+Ward+15,+Nishtar+Hospital,+Ward+No.+13+14+15,+Gillani+Colony,+Multan",
  // Department timings. Days not listed (Sunday) are shown as closed.
  openingHours: [
    { day: "Monday", short: "Mon", schemaDay: "Monday", open: "08:00", close: "15:00", label: "8:00 AM – 3:00 PM" },
    { day: "Tuesday", short: "Tue", schemaDay: "Tuesday", open: "08:00", close: "15:00", label: "8:00 AM – 3:00 PM" },
    { day: "Wednesday", short: "Wed", schemaDay: "Wednesday", open: "08:00", close: "15:00", label: "8:00 AM – 3:00 PM" },
    { day: "Thursday", short: "Thu", schemaDay: "Thursday", open: "08:00", close: "15:00", label: "8:00 AM – 3:00 PM" },
    { day: "Friday", short: "Fri", schemaDay: "Friday", open: "08:00", close: "13:00", label: "8:00 AM – 1:00 PM" },
    { day: "Saturday", short: "Sat", schemaDay: "Saturday", open: "08:00", close: "15:00", label: "8:00 AM – 3:00 PM" },
  ],
  hoursSummary: "Mon–Thu & Sat: 8:00 AM – 3:00 PM · Fri: 8:00 AM – 1:00 PM",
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
 * 14. NAVIGATION (usually no need to edit)
 * ------------------------------------------------------------------------- */

export const navigation = [
  { label: "Home", href: "/#top" },
  { label: "About", href: "/#about" },
  { label: "Expertise", href: "/#expertise" },
  { label: "Welcome", href: "/#welcome" },
  { label: "Training", href: "/#programs" },
  { label: "Gallery", href: "/#gallery" },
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

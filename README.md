# Ophthalmic Wet Lab: Department of Ophthalmology, Nishtar Hospital, Multan

A mobile-first information website for the department's **in-person** wetlab surgical training, with an integrated **workshop registration portal and admin dashboard**. Built with [Astro](https://astro.build) (static output), plain CSS and vanilla JavaScript, with Netlify Functions, Supabase (PostgreSQL + Auth) and Resend for the portal.

- Public pages are static; website content lives in **one file**: `src/data/siteConfig.js`.
- **Workshop registration portal** at `/registration/` with live seat availability, plus a secure admin dashboard at `/admin/`. Every application is approved manually, and capacity can't be exceeded.
- Workshops, capacities, applications and email templates live in the **database** and are managed from the admin dashboard.
- Portal docs: [Architecture](docs/ARCHITECTURE.md) · [Setup & deployment](docs/DEPLOYMENT.md) · [Security & privacy](docs/SECURITY.md)

---

## 1. Run it locally

Requirements: [Node.js](https://nodejs.org) 22.23.4 or newer (Node 24 LTS recommended).

```bash
npm install        # install dependencies (first time only)
npm run dev        # start local dev server → http://localhost:4321 (static pages only)
npm run build      # create the production site in dist/
npm run preview    # preview the production build locally
npm test           # run the automated test suite (no database needed)
```

To run the registration portal locally (pages + API), copy `.env.example` to `.env` with **non-production** values and run `npx netlify-cli dev`. Keep `EMAIL_MODE=mock` so no real email is sent; captured emails are listed with `npm run mail:outbox`. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) §6.

---

## 2. Project structure

```
├── astro.config.mjs        Astro config (static output + sitemap)
├── netlify.toml            Netlify build settings, functions, rewrite & headers
├── netlify/functions/      Registration & admin API (one file per endpoint)
├── server/                 Shared server code: handlers/, lib/ (validation,
│                           encryption, auth, email, CSV)
├── supabase/migrations/    Database schema, business-logic functions, RLS, seed data
├── scripts/create-admin.mjs  Provision administrator accounts (logic in scripts/lib/)
├── tests/                  Unit, database (PGlite) and end-to-end workflow tests
├── docs/                   Portal architecture, deployment and security docs
├── public/                 Files served as-is
│   ├── images/             Logo, hero, about, programs/, gallery/, testimonials/
│   ├── videos/             Self-hosted promo videos (optional)
│   ├── favicon/            Favicons
│   └── site.webmanifest
└── src/
    ├── data/siteConfig.js  ← ALL editable content
    ├── components/         Header, Hero, About, Programs, ProgramCard, WhyChoose,
    │                       Gallery, RegistrationSteps, Fees, Testimonials,
    │                       Contact, Footer, RegisterButton, Icon, …
    ├── layouts/BaseLayout.astro   SEO meta, Open Graph, schema, header/footer
    ├── pages/              index, privacy, 404, robots.txt,
    │                       registration/ (form, success), admin/ (dashboard)
    ├── layouts/AdminLayout.astro  Admin dashboard shell
    ├── scripts/main.js     Mobile menu, lightbox, notices, scroll reveal
    └── styles/global.css   Design system & all styles
```

---

## 3. Editing content

Open **`src/data/siteConfig.js`**. It is organised into numbered sections with comments.

| What | Where in `siteConfig.js` |
| --- | --- |
| Website name, department, institution, site URL, SEO text | `site` |
| "Workshop Registration" button text, homepage section text | `workshopRegistration` |
| Hero text and background images | `hero` |
| About the Department (official text) | `about` |
| Our Areas of Expertise (5 specialties, no fees) | `expertise` |
| Head of Department's welcome message (official text, optional authentic photo) | `hodMessage` |
| Training program(s): title, description, fee note, image | `programsSection`, `programs` |
| Currency | `currency` (default `"PKR"`) |
| Our Training Approach items | `whyChoose` |
| Gallery photos & videos | `gallery` |
| Registration steps | `registrationSteps` |
| Payment account details (section hidden while `isPlaceholder: true`) | `payment` |
| Testimonials (HOD remarks + genuine trainee feedback) | `testimonials` |
| Email, phone, WhatsApp, location, Google Maps, department timings | `contact` |
| Social media links | `social` |
| Photo credits / licences (shown on `/credits/`) | `src/data/imageCredits.js` + `IMAGE_CREDITS.md` |

**Placeholder rules**

- Text in `[square brackets]` is a placeholder.
- Empty strings (`""`) hide an item (phone, WhatsApp, social links). The Fees & Payment section stays hidden until `payment.isPlaceholder` is set to `false` with real account details.
- Empty phone, email, WhatsApp, map and social values are hidden automatically or shown as "to be added". The site never shows a broken link.

### 3.1 Workshop Registration (the only registration journey)

The three wet lab workshops (Suturing on Silicon Pads, Squint Station, Primary Eyelid Laceration and Eyelid Defect Repair) are registered **on this website** at `/registration/`.

- Workshop names, capacities and open/closed status: **Admin → Workshops**, not `siteConfig.js`.
- Applications, approvals, waitlist, fees, emails and CSV reports: **Admin → Registrations / Reports**.
- Email templates, notification recipients and eligibility rules: **Admin → Settings**.
- Every registration button on the site (header, mobile menu, hero, homepage section, "How to Register", footer) is labelled **Workshop Registration** and opens `/registration/`. Old `/register` links redirect there. `npm run check:links` fails the build check if any other registration link appears.
- The Cataract Surgery Training is shown for **information only** (PKR 3,000, which applies to that programme only) with a "contact the department" note. It has no online registration.

First-time setup (Supabase, Resend, environment variables, admin accounts) is described in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

### 3.2 Training programs & fees

Edit each entry in `programs`:

```js
{
  id: "cataract-surgery",              // unique, lowercase, no spaces
  title: "Cataract Surgery Training",
  description: "Short description…",
  duration: "2 days",
  fee: 25000,                          // number, or null → "To be announced"
  dates: ["15–16 March 2027", "10–11 May 2027"],
  image: "/images/programs/cataract.jpg",
  imageAlt: "Participant practising phacoemulsification on a wet-lab model",
  registrationUrl: "",                 // optional program-specific form
  isPlaceholder: false,                // removes the "Sample details" label
}
```

Add or remove programs by adding or removing entries. The fee table updates itself.

### 3.3 Payment details

Fill in the `payment.methods[].details` values (bank name, account title, account number / IBAN, JazzCash / Easypaisa number), then set `payment.isPlaceholder: false` to show the Fees & Payment section on the website.
**Never** enter passwords, PINs, OTPs or card numbers.

### 3.4 Contact, WhatsApp & map

- `phone`: e.g. `"+92 300 1234567"`
- `email`: e.g. `"training@hospital.org"`
- `whatsappNumber`: digits only, international format, e.g. `"923001234567"`. When this is set, a floating WhatsApp button appears.
- `mapEmbedUrl`: Google Maps → **Share** → **Embed a map** → copy only the URL inside `src="…"`.
- `mapLink`: Google Maps → **Share** → **Copy link**.

---

## 4. Replacing images, logo & videos

Put files in `public/` and update the path in `siteConfig.js` (paths start with `/`, e.g. `public/images/hero.jpg` → `"/images/hero.jpg"`).

| Image | Config key | Recommended size |
| --- | --- | --- |
| Logo | `site.logo` | Square SVG or PNG, ≥ 192×192, works on a white circle |
| Hero background | `hero.backgroundImage` | Landscape JPG/WebP, 1920×1080, **< 300 KB** |
| About image | `about.image` | 1200×900 (4:3) |
| Program images | `programs[].image` | 1280×800 (16:10) |
| Gallery photos | `gallery.items[]` | ~1200×1200, the first one is shown large |
| Testimonial photos | `testimonials.items[].photo` | Square, ~200×200 |
| Social share image | `site.ogImage` | **1200×630 JPG** |
| Favicon | `public/favicon/` | Replace `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png` (180×180), `icon-192.png`, `icon-512.png` |

**Image optimisation:** compress photos before adding them, e.g. with [Squoosh](https://squoosh.app) (free, in-browser). Choose WebP or JPG at quality 75–80. Keep each photo under ~300 KB. All images below the hero are lazy-loaded automatically.

Always write a meaningful `alt` / `imageAlt` describing the image. It helps accessibility and SEO.

After replacing placeholders, you can delete the unused `*-placeholder.svg` files.

### Videos

In `gallery.items`, either:

```js
// Self-hosted (put the file in public/videos/; keep under ~20 MB, MP4/H.264)
{ type: "video", src: "/videos/promo.mp4", poster: "/images/gallery/promo-poster.jpg",
  alt: "Promotional video of the wet-lab training", caption: "Inside our wet-lab" },

// YouTube (recommended for longer videos; loads only when clicked)
{ type: "youtube", youtubeId: "YOUR_VIDEO_ID", poster: "",
  alt: "Promotional video", caption: "Program overview" },
```

The `youtubeId` is the part after `v=` in a YouTube URL.

---

## 5. Deploy to Netlify

### Option A: Connect a GitHub repository (recommended, auto-deploys on every change)

1. Create a **new empty repository** on GitHub (private is fine).
2. In this project folder:
   ```bash
   git init
   git add .
   git commit -m "Initial website"
   git branch -M main
   git remote add origin https://github.com/<your-account>/<repo-name>.git
   git push -u origin main
   ```
3. Log in to [app.netlify.com](https://app.netlify.com) → **Add new site** → **Import an existing project** → **GitHub** → choose the repository.
4. Netlify reads `netlify.toml` automatically. Confirm:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
   - (Node version 24 is set in `netlify.toml`.)
5. Click **Deploy**. You'll get a URL like `https://random-name.netlify.app`.
6. *(Optional)* **Site configuration → Change site name** to pick a nicer subdomain.
7. Put the final URL in `site.url` in `siteConfig.js`, commit and push. This is needed for correct SEO, the sitemap and social previews.

### Option B: Manual drag-and-drop (no GitHub)

1. Run `npm run build`.
2. Go to [app.netlify.com/drop](https://app.netlify.com/drop) and drag the **`dist`** folder onto the page.
3. Repeat (build + drag) whenever you change content.

### Custom domain (optional)

Netlify → **Domain management** → **Add a domain** and follow the DNS instructions. HTTPS is provided free. Then update `site.url`.

### After going live

- Submit `https://your-domain/sitemap-index.xml` in [Google Search Console](https://search.google.com/search-console).
- Test the social preview with the [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/).

---

## 6. SEO & accessibility features

- Unique page titles, meta descriptions, canonical URLs
- Open Graph & Twitter card metadata (`site.ogImage`)
- `EducationalOrganization` JSON-LD that only includes **real** details (placeholders are left out automatically)
- Auto-generated `sitemap-index.xml` and `robots.txt`
- Semantic HTML, a single `<h1>`, logical heading order
- Skip link, keyboard-accessible menu and lightbox (Esc / arrow keys), visible focus rings
- Respects "reduced motion" settings; content stays visible without JavaScript
- Self-hosted fonts, explicit image dimensions (no layout shift), lazy-loaded images, under 4 KB of JavaScript

---

## 7. Information still needed from the department

- [ ] Official department name and short name (`site.departmentName`, `site.shortName`)
- [ ] Hospital / institution name (`site.institutionName`)
- [ ] Department logo (SVG or PNG)
- [ ] Final website URL / domain (`site.url`)
- [ ] Department introduction, training objectives, faculty description, facilities list (`about`)
- [ ] Confirmed list of training programs, with for each one: title, description, duration, fee, dates, photo
- [ ] Hero background photo (wet-lab / surgical training, landscape)
- [ ] About-section photo
- [ ] Gallery photos (6+ recommended), with short captions
- [ ] Promotional video (MP4 file or YouTube link), optional
- [ ] Bank transfer details (bank, account title, account number, IBAN, branch)
- [ ] JazzCash / Easypaisa details (account title, mobile account number)
- [ ] Payment reference and verification procedure (confirm or edit the default text)
- [ ] Genuine testimonials, with participants' permission (name, institution/country, text, optional photo)
- [ ] Address, phone, email, WhatsApp number, office hours
- [ ] Google Maps embed URL and share link
- [ ] Social media links (Facebook, Instagram, YouTube, LinkedIn, X)
- [ ] Social share image (1200×630), optional; a generic one is included
- [ ] Review of the privacy notice (`src/pages/privacy.astro`)

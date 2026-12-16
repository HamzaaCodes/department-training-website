# Ophthalmic Wet Lab: Department of Ophthalmology, Nishtar Hospital, Multan

A mobile-first information website for the department's **in-person** wetlab surgical training. Built with [Astro](https://astro.build) (static output), plain CSS and vanilla JavaScript, hosted on Netlify.

- Every page is static; website content lives in **one file**: `src/data/siteConfig.js`.
- Every registration call-to-action is a single **Register** button. Until a Google Form is configured it shows "Registration will open soon." (see §3.1).
- The former online workshop registration portal (`/registration/`) and admin dashboard (`/admin/`) have been **removed**. Two scheduled functions still look after the records that portal left in the database: see [docs/BACKEND.md](docs/BACKEND.md).

---

## 1. Run it locally

Requirements: [Node.js](https://nodejs.org) 22.23.4 or newer (Node 24 LTS recommended).

```bash
npm install        # install dependencies (first time only)
npm run dev        # start local dev server → http://localhost:4321 (static pages only)
npm run build      # create the production site in dist/
npm run preview    # preview the production build locally
npm test           # run the automated test suite (no database needed; builds the site)
npm run check:links  # after a build: links, anchors and Register-button audit of dist/
```

---

## 2. Project structure

```
├── astro.config.mjs        Astro config (static output + sitemap)
├── netlify.toml            Netlify build settings, redirects (removed routes) & headers
├── netlify/functions/      Scheduled maintenance only (retention purge, email queue)
├── server/                 Code for those scheduled functions (handlers/, lib/)
├── supabase/migrations/    Database history of the former registration portal (kept)
├── scripts/check-links.mjs Post-build audit of dist/
├── tests/                  Unit, database (PGlite), scheduled-job and site-build tests
├── docs/BACKEND.md         What remains of the former portal's backend
├── public/                 Files served as-is
│   ├── images/             Logo, hero, about, programs/, gallery/, testimonials/
│   ├── videos/             Self-hosted promo videos (optional)
│   ├── favicon/            Favicons
│   └── site.webmanifest
└── src/
    ├── data/siteConfig.js  ← ALL editable content
    ├── components/         Header, Hero, About, Programs, ProgramCard, WhyChoose,
    │                       Gallery, Fees, Testimonials, Contact, Footer,
    │                       RegisterButton, RegisterDialog, Icon, …
    ├── layouts/BaseLayout.astro   SEO meta, Open Graph, schema, header/footer
    ├── lib/registrationForm.js    Google Form URL validation (Register buttons)
    ├── pages/              index, privacy, credits, 404, robots.txt
    ├── scripts/main.js     Mobile menu, lightbox, Register dialog, scroll reveal
    └── styles/global.css   Design system & all styles
```

---

## 3. Editing content

Open **`src/data/siteConfig.js`**. It is organised into numbered sections with comments.

| What | Where in `siteConfig.js` |
| --- | --- |
| Website name, department, institution, site URL, SEO text | `site` |
| "Register" button label, Google Form URL fallback, "opening soon" message | `registration` |
| Hero text and background images | `hero` |
| About the Department (official text) | `about` |
| Our Areas of Expertise (5 specialties, no fees) | `expertise` |
| Head of Department's welcome message (official text, optional authentic photo) | `hodMessage` |
| Training program(s): title, description, fee note, image | `programsSection`, `programs` |
| Currency | `currency` (default `"PKR"`) |
| Our Training Approach items | `whyChoose` |
| Gallery photos & videos | `gallery` |
| Payment account details (section hidden while `isPlaceholder: true`) | `payment` |
| Testimonials (HOD remarks + genuine trainee feedback) | `testimonials` |
| Email, phone, WhatsApp, location, Google Maps, department timings | `contact` |
| Social media links | `social` |
| Photo credits / licences (shown on `/credits/`) | `src/data/imageCredits.js` + `IMAGE_CREDITS.md` |

**Placeholder rules**

- Text in `[square brackets]` is a placeholder.
- Empty strings (`""`) hide an item (phone, WhatsApp, social links). The Fees & Payment section stays hidden until `payment.isPlaceholder` is set to `false` with real account details.
- Empty phone, email, WhatsApp, map and social values are hidden automatically or shown as "to be added". The site never shows a broken link.

### 3.1 Register buttons and the Google Form

The header (desktop and mobile menu), the hero and the training card each have the same **Register** button. They all behave identically:

- **No form configured** (the default): a message appears: *"Registration will open soon. We are preparing the registration form. Please check back soon for updates."* with a Close button (Esc, the × button or a click outside also close it).
- **Google Form configured**: the button opens the form in a new tab.

To publish the form, set **`PUBLIC_REGISTRATION_FORM_URL`** in Netlify → *Site configuration → Environment variables* to the form's public link (`https://docs.google.com/forms/d/e/…/viewform` or `https://forms.gle/…`), then **trigger a redeploy** (*Deploys → Trigger deploy*). No code change is needed. `registration.formUrl` in `siteConfig.js` is used only when the variable is not set.

Only HTTPS Google Forms addresses are accepted (`src/lib/registrationForm.js`). Anything else (another website, `http://`, a malformed value) is ignored and the "opening soon" message is shown instead, so the button can never redirect visitors to an arbitrary site.

The Cataract Surgery Training fee (PKR 3,000) applies to that programme only.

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
- Skip link, keyboard-accessible menu, lightbox and Register message (Esc / arrow keys, focus kept inside dialogs and returned afterwards), visible focus rings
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

// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import { site } from "./src/data/siteConfig.js";

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  site: site.url,
  output: "static",
  trailingSlash: "ignore",
  integrations: [
    sitemap({
      // Keep error, admin and post-submission pages out of the sitemap.
      filter: (page) => !page.includes("/404") && !page.includes("/admin") && !page.includes("/registration/success"),
    }),
  ],
  build: {
    inlineStylesheets: "auto",
  },
});

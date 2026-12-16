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
      // Keep the error page out of the sitemap.
      filter: (page) => !page.includes("/404"),
    }),
  ],
  build: {
    inlineStylesheets: "auto",
  },
});

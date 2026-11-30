import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";

/**
 * Render Static Sites: if dist/404.html exists, unmatched paths (e.g. /property/…)
 * are served as HTTP 404 — Google sees "not found". SPA rewrites need no 404.html.
 */
function removeSpa404Plugin() {
  return {
    name: "remove-spa-404",
    closeBundle() {
      const fallback = join(process.cwd(), "dist", "404.html");
      if (existsSync(fallback)) {
        unlinkSync(fallback);
        console.log("[vite] removed dist/404.html so SPA rewrites return HTTP 200");
      }
    }
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), removeSpa404Plugin()]
});

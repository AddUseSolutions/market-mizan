/**
 * Copy index.html into known static route folders so hard refreshes return 200.
 * Also delete dist/404.html — on Render that file forces HTTP 404 for /property/*,
 * which is what Google was indexing as "not found".
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const indexFile = path.join(dist, "index.html");
const bad404 = path.join(dist, "404.html");

const ROUTES = [
  "about",
  "contact",
  "premium",
  "compare",
  "login",
  "list-your-property",
  "privacy",
  "terms",
  "legal-notice",
  "sitemap",
  "neighborhoods",
  "insights",
  "insights/renting",
  "insights/renting/find-a-home",
  "insights/renting/kinds-of-homes",
  "insights/renting/the-viewing",
  "insights/renting/the-lease",
  "insights/buying",
  "insights/buying/compare-the-price",
  "insights/buying/papers-and-the-seller",
  "insights/buying/the-building-not-the-land",
  "insights/moving",
  "insights/moving/before-you-fly",
  "insights/building",
  "insights/financing",
  "insights/living",
  "insights/living/bills-and-the-compound",
  "insights/selling",
  "insights/sub-cities",
  "insights/sub-cities/where-newcomers-live",
  "insights/prices",
  "my-listings",
  "dashboard",
  "dashboard/city-map",
  "dashboard/market-intelligence",
  "analytics",
  "admin",
  "set-password",
  "search"
];

if (!fs.existsSync(indexFile)) {
  console.error("[spa-fallback] missing dist/index.html — run vite build first");
  process.exit(1);
}

if (fs.existsSync(bad404)) {
  fs.unlinkSync(bad404);
  console.log("[spa-fallback] removed dist/404.html (was causing HTTP 404 for listing URLs)");
}

for (const route of ROUTES) {
  const dir = path.join(dist, route);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(indexFile, path.join(dir, "index.html"));
}

console.log(`[spa-fallback] copied index.html into ${ROUTES.length} route folders`);

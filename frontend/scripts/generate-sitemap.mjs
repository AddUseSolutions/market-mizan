#!/usr/bin/env node
/**
 * Build-time sitemap for listing detail URLs.
 * Prefers the API XML sitemap (no anti-scrape), falls back to paged JSON with a browser UA.
 *
 * Env:
 *   VITE_API_URL or SITEMAP_API_URL — API origin without /api
 *   SITE_URL — default https://mmizan.com
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");
const siteUrl = (process.env.SITE_URL || process.env.PUBLIC_SITE_URL || "https://mmizan.com").replace(/\/$/, "");
const apiBase = (process.env.SITEMAP_API_URL || process.env.VITE_API_URL || "https://market-mizan-api.onrender.com").replace(
  /\/$/,
  ""
);

const BROWSER_UA =
  "Mozilla/5.0 (compatible; MarketMizanSitemap/1.0; +https://mmizan.com/) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";

function escapeXml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function urlEntry(loc, { lastmod, changefreq = "weekly", priority = "0.7" } = {}) {
  const lm = lastmod ? `\n    <lastmod>${escapeXml(lastmod)}</lastmod>` : "";
  return `  <url>\n    <loc>${escapeXml(loc)}</loc>${lm}\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
}

async function fetchFromApiXml() {
  const url = `${apiBase}/api/sitemap.xml`;
  const res = await fetch(url, {
    headers: { Accept: "application/xml,text/xml,*/*", "User-Agent": BROWSER_UA }
  });
  if (!res.ok) throw new Error(`API sitemap ${res.status}`);
  const xml = await res.text();
  if (!/<url[\s>]/i.test(xml)) throw new Error("API sitemap had no <url> entries");
  // Re-home locs to SITE_URL if API used a different public host.
  return xml.replace(/https?:\/\/[^/]+\/property\//g, `${siteUrl}/property/`);
}

async function fetchListingIdsViaJson() {
  const ids = [];
  let page = 1;
  const limit = 100;
  const maxPages = 50;
  while (page <= maxPages) {
    const url = `${apiBase}/api/properties?limit=${limit}&page=${page}&sort=ranked`;
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": BROWSER_UA }
    });
    if (!res.ok) throw new Error(`API ${res.status} for ${url}`);
    const data = await res.json();
    const props = data.properties || [];
    for (const p of props) {
      if (p?.property_id) ids.push({ id: p.property_id, scraped: p.scraped_at || p.last_seen || null });
    }
    const totalPages = Number(data.totalPages || 1);
    if (page >= totalPages || props.length === 0) break;
    page += 1;
  }
  return ids;
}

async function main() {
  const today = new Date().toISOString().slice(0, 10);
  let xml = "";

  try {
    xml = await fetchFromApiXml();
    const count = (xml.match(/<url>/gi) || []).length;
    console.log(`[sitemap] copied API sitemap (${count} URLs) from ${apiBase}`);
  } catch (err) {
    console.warn(`[sitemap] API XML failed (${err.message}) — trying JSON pages`);
    try {
      const listings = await fetchListingIdsViaJson();
      console.log(`[sitemap] fetched ${listings.length} listings via JSON`);
      const body = listings
        .map((row) => {
          const lastmod = row.scraped ? String(row.scraped).slice(0, 10) : today;
          return urlEntry(`${siteUrl}/property/${encodeURIComponent(row.id)}`, { lastmod });
        })
        .join("\n");
      xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body || `  <!-- No listings available at build time (${today}) -->`}
</urlset>
`;
    } catch (err2) {
      console.warn(`[sitemap] JSON fetch failed (${err2.message}) — writing empty listings sitemap`);
      xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <!-- No listings available at build time (${today}) -->
</urlset>
`;
    }
  }

  fs.writeFileSync(path.join(publicDir, "sitemap-listings.xml"), xml, "utf8");
  console.log(`[sitemap] wrote ${path.join(publicDir, "sitemap-listings.xml")}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 0;
});

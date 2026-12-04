/**
 * Write dist/property/<id>/index.html for every live listing.
 * Render static hosting only returns 200 for a real file (or a one-segment rewrite).
 * A direct /property/RE123 link otherwise is the bare text "Not Found".
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const distIndex = path.join(root, "dist", "index.html");
const apiBase = (process.env.SITEMAP_API_URL || process.env.VITE_API_URL || "https://market-mizan-api.onrender.com").replace(
  /\/$/,
  ""
);
const siteUrl = (process.env.SITE_URL || "https://mmizan.com").replace(/\/$/, "");
const UA =
  "Mozilla/5.0 (compatible; MarketMizanSitemap/1.0; +https://mmizan.com/) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shellHtml(template, { id, title, blurb, canonicalId }) {
  const pageTitle = `${title || "Home"} — Market Mizan`;
  const description = (blurb || `${title || "Listing"} on Market Mizan, Addis Ababa.`).replace(/\s+/g, " ").trim().slice(0, 160);
  const url = `${siteUrl}/property/${encodeURIComponent(canonicalId || id)}`;
  let html = template;
  html = html.replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(pageTitle)}</title>`);
  html = html.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${escapeHtml(description)}" />`
  );
  html = html.replace(
    /<link rel="canonical" href="[^"]*"\s*\/?>/i,
    `<link rel="canonical" href="${escapeHtml(url)}" />`
  );
  html = html.replace(
    /<meta property="og:title" content="[^"]*"\s*\/?>/i,
    `<meta property="og:title" content="${escapeHtml(pageTitle)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:description" content="${escapeHtml(description)}" />`
  );
  html = html.replace(
    /<meta property="og:url" content="[^"]*"\s*\/?>/i,
    `<meta property="og:url" content="${escapeHtml(url)}" />`
  );
  return html;
}

async function loadListings() {
  try {
    const res = await fetch(`${apiBase}/api/listing-shells`, {
      headers: { Accept: "application/json", "User-Agent": UA }
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.listings) && data.listings.length) return data.listings;
    }
  } catch {
    /* fall through to sitemap */
  }
  const res = await fetch(`${apiBase}/api/sitemap.xml`, {
    headers: { Accept: "application/xml", "User-Agent": UA }
  });
  if (!res.ok) throw new Error(`sitemap HTTP ${res.status}`);
  const xml = await res.text();
  const ids = [...xml.matchAll(/\/property\/([^<]+)</g)].map((m) => decodeURIComponent(m[1]));
  return ids.map((id) => ({ property_id: id, title: `Home ${id}`, blurb: "" }));
}

async function main() {
  if (!fs.existsSync(distIndex)) {
    console.error("[property-shells] missing dist/index.html");
    process.exit(1);
  }
  const template = fs.readFileSync(distIndex, "utf8");
  let listings = [];
  try {
    listings = await loadListings();
  } catch (err) {
    console.warn(`[property-shells] could not load listings (${err.message}) — direct links rely on the /property/* rewrite`);
    return;
  }
  let written = 0;
  function writeShell(id, fields) {
    if (!id || id.includes("..") || id.includes("/") || id.includes("\\")) return;
    const dir = path.join(root, "dist", "property", id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), shellHtml(template, fields), "utf8");
    written += 1;
  }
  for (const row of listings) {
    const id = String(row.property_id || "").trim();
    writeShell(id, { id, title: row.title, blurb: row.blurb });
    const numericId = Number(row.id);
    if (Number.isInteger(numericId) && numericId > 0) {
      writeShell(`MM${numericId}`, {
        id: `MM${numericId}`,
        title: row.title,
        blurb: row.blurb,
        canonicalId: id
      });
    }
  }
  console.log(`[property-shells] wrote ${written} listing pages`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 0;
});

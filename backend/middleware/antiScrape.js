/**
 * Soft anti-scrape layer for public listing APIs.
 * Not a substitute for Cloudflare — slows bulk bots and blocks obvious scrapers.
 *
 * Trusted partners (EPM sync) may bypass via:
 * - ANTI_SCRAPE_ALLOW_IPS (comma-separated), e.g. 216.10.241.42
 * - PARTNER_API_KEYS / EPM_SYNC_API_KEY + header X-Mizan-Partner-Key or X-Api-Key
 */

const BLOCKED_UA =
  /(?:^|[^a-z])(?:scrapy|curl\/|wget|python-requests|python-urllib|aiohttp|httpx\/|libwww-perl|Go-http-client|Java\/|php\/|mechanize|httpclient|okhttp|postmanruntime|insomnia|paw\/|restsharp)/i;

function looksLikeBrowser(ua) {
  if (!ua || ua.length < 20) return false;
  if (BLOCKED_UA.test(ua)) return false;
  // Real browsers almost always advertise Mozilla/ or a known engine.
  return /mozilla\/|chrome\/|safari\/|firefox\/|edg\/|opr\//i.test(ua);
}

function parseCsvEnv(value) {
  return String(value || "")
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clientIp(req) {
  const raw = String(req.ip || req.socket?.remoteAddress || "");
  return raw.replace(/^::ffff:/i, "").trim();
}

function partnerKeys() {
  return new Set([
    ...parseCsvEnv(process.env.PARTNER_API_KEYS),
    ...parseCsvEnv(process.env.EPM_SYNC_API_KEY)
  ]);
}

function partnerIps() {
  return new Set(parseCsvEnv(process.env.ANTI_SCRAPE_ALLOW_IPS));
}

function partnerKeyFromRequest(req) {
  return String(req.get("x-mizan-partner-key") || req.get("x-api-key") || "").trim();
}

/** True when the caller is an allowlisted IP or presents a valid partner key. */
function isPartnerRequest(req) {
  const ip = clientIp(req);
  if (ip && partnerIps().has(ip)) return true;
  const key = partnerKeyFromRequest(req);
  if (key && partnerKeys().has(key)) return true;
  return false;
}

/** Apply to bulk listing / map dump routes. */
function antiScrapeListings(req, res, next) {
  if (isPartnerRequest(req)) {
    res.setHeader("X-Mizan-Partner", "1");
    return next();
  }
  const ua = String(req.get("user-agent") || "");
  if (!looksLikeBrowser(ua)) {
    return res.status(403).json({ message: "Forbidden" });
  }
  // Discourage indexing/mirroring of raw JSON dumps.
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.setHeader("Cache-Control", "private, max-age=30");
  next();
}

module.exports = {
  antiScrapeListings,
  looksLikeBrowser,
  isPartnerRequest,
  clientIp,
  partnerKeyFromRequest
};

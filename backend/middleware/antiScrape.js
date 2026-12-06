/**
 * Soft anti-scrape for public listing APIs + EPM/partner bypass.
 *
 * Partner allow (checked first, before UA / rate limits):
 *   1) valid X-Mizan-Partner-Key / X-Api-Key  (EPM_SYNC_API_KEY or PARTNER_API_KEYS)
 *   2) OR client IP in ANTI_SCRAPE_ALLOW_IPS
 * Otherwise existing browser UA rules apply.
 */

const BLOCKED_UA =
  /(?:^|[^a-z])(?:scrapy|curl\/|wget|python-requests|python-urllib|aiohttp|httpx\/|libwww-perl|Go-http-client|Java\/|php\/|mechanize|httpclient|okhttp|postmanruntime|insomnia|paw\/|restsharp)/i;

function looksLikeBrowser(ua) {
  if (!ua || ua.length < 20) return false;
  if (BLOCKED_UA.test(ua)) return false;
  return /mozilla\/|chrome\/|safari\/|firefox\/|edg\/|opr\//i.test(ua);
}

function parseCsvEnv(value) {
  return String(value || "")
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Trust client-IP headers only when an edge in front overwrites them.
 * Render's edge (Cloudflare) does, so the default stays "true".
 * Behind Traefik alone (Coolify, no Cloudflare) any visitor could send
 * CF-Connecting-IP and pose as an allowlisted partner: set
 * TRUST_FORWARDED_IP_HEADERS=false there and rely on req.ip (trust proxy).
 */
function trustForwardedIpHeaders() {
  return !/^(0|false|no|off)$/i.test(String(process.env.TRUST_FORWARDED_IP_HEADERS || "true").trim());
}

/** Prefer Cloudflare / proxy headers (Render sits behind CF). */
function clientIp(req) {
  if (!trustForwardedIpHeaders()) {
    return String(req.ip || req.socket?.remoteAddress || "")
      .replace(/^::ffff:/i, "")
      .trim();
  }
  const cf = String(req.get("cf-connecting-ip") || "").trim();
  if (cf) return cf.replace(/^::ffff:/i, "");
  const real = String(req.get("x-real-ip") || "").trim();
  if (real) return real.replace(/^::ffff:/i, "");
  const forwarded = String(req.get("x-forwarded-for") || "")
    .split(",")[0]
    .trim();
  if (forwarded) return forwarded.replace(/^::ffff:/i, "");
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

/** Match keys even if a hyphen was added/removed in WhatsApp copy-paste. */
function keyMatchesConfigured(presented, configured) {
  if (!presented || !configured.size) return false;
  if (configured.has(presented)) return true;
  const compact = presented.replace(/-/g, "");
  for (const k of configured) {
    if (String(k).replace(/-/g, "") === compact) return true;
  }
  return false;
}

function hasValidPartnerKey(req) {
  return keyMatchesConfigured(partnerKeyFromRequest(req), partnerKeys());
}

/**
 * True when valid partner key OR allowlisted IP.
 * Order matches Benjam’s sync contract.
 */
function isPartnerRequest(req) {
  if (hasValidPartnerKey(req)) return true;
  const ip = clientIp(req);
  return Boolean(ip && partnerIps().has(ip));
}

/** Early middleware: mark partner before global /api rate limiter. */
function attachPartnerFlag(req, _res, next) {
  if (isPartnerRequest(req)) {
    req.mizanPartner = true;
  }
  next();
}

/** Apply to bulk listing / map dump routes. Partner first, then UA gate. */
function antiScrapeListings(req, res, next) {
  if (req.mizanPartner || isPartnerRequest(req)) {
    req.mizanPartner = true;
    res.setHeader("X-Mizan-Partner", "1");
    return next();
  }
  const ua = String(req.get("user-agent") || "");
  if (!looksLikeBrowser(ua)) {
    return res.status(403).json({ message: "Forbidden" });
  }
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.setHeader("Cache-Control", "private, max-age=30");
  next();
}

/**
 * Dedicated partner routes: key or allowlisted IP required.
 * Returns 401 (not Forbidden) so ops can tell auth vs anti-scrape apart.
 */
function requirePartner(req, res, next) {
  if (req.mizanPartner || isPartnerRequest(req)) {
    req.mizanPartner = true;
    res.setHeader("X-Mizan-Partner", "1");
    return next();
  }
  const presented = partnerKeyFromRequest(req);
  if (presented && partnerKeys().size === 0) {
    return res.status(503).json({
      message: "Partner key is not configured on the API yet. Set EPM_SYNC_API_KEY and redeploy."
    });
  }
  return res.status(401).json({
    message: "Partner key or allowlisted IP required. Send header X-Mizan-Partner-Key."
  });
}

function logPartnerConfig() {
  const keys = partnerKeys().size;
  const ips = [...partnerIps()];
  console.log(
    `[partner] sync ready: keys=${keys} ips=${ips.length ? ips.join(",") : "(none)"}` +
      (keys === 0 ? " — WARNING: set EPM_SYNC_API_KEY on Render and redeploy" : "")
  );
}

module.exports = {
  antiScrapeListings,
  attachPartnerFlag,
  requirePartner,
  looksLikeBrowser,
  isPartnerRequest,
  clientIp,
  partnerKeyFromRequest,
  hasValidPartnerKey,
  logPartnerConfig
};

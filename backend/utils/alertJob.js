// Alerts v1: once a day, email each seeker the new listings that match their saved searches.
// - only users with a verified phone, a granted email channel consent and an email address
// - only listings first seen in the last ALERT_LOOKBACK_DAYS (default 3) and never sent before for that search
// - at most ALERT_MAX_PER_EMAIL listings per email (default 10), verified listings first
// WhatsApp alerts follow once Meta has approved a template (same delivery table, channel "whatsapp").
const crypto = require("crypto");
const { query } = require("../db/connection");
const { sendMail, PUBLIC_MAILBOX } = require("./mail");
const { matchListing } = require("./alertMatcher");
const { getEtbPerUsd } = require("./fxRate");
const { formatListingRef } = require("./listingRef");
const { resolvePublicFrontendUrl } = require("./userInvites");

const LOOKBACK_DAYS = () => Math.max(1, Number(process.env.ALERT_LOOKBACK_DAYS) || 3);
const MAX_PER_EMAIL = () => Math.min(Math.max(Number(process.env.ALERT_MAX_PER_EMAIL) || 10, 1), 30);

function alertsEnabled(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env.ALERTS_ENABLED || "").trim());
}

function unsubscribeToken(userId) {
  const secret = process.env.JWT_SECRET || "";
  return crypto.createHmac("sha256", secret).update(`alerts-off:${userId}`).digest("hex").slice(0, 32);
}

function verifyUnsubscribe(userId, token) {
  const expected = unsubscribeToken(userId);
  const got = String(token || "");
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

function apiBase() {
  return String(process.env.PUBLIC_API_URL || process.env.API_PUBLIC_URL || "https://api.mmizan.com").replace(/\/+$/, "");
}

async function loadRecipients({ userId } = {}) {
  const [rows] = await query(
    `WITH latest AS (
       SELECT DISTINCT ON (user_id, consent_type) user_id, consent_type, granted
       FROM consent_log ORDER BY user_id, consent_type, created_at DESC
     )
     SELECT u.id, u.full_name, u.first_name, u.email, u.language
     FROM users u
     JOIN latest l ON l.user_id = u.id AND l.consent_type = 'channel_email' AND l.granted
     WHERE u.email IS NOT NULL AND u.email <> ''
       AND COALESCE(u.is_active, TRUE) ${userId ? "AND u.id = ?" : ""}`,
    userId ? [userId] : []
  );
  return rows;
}

async function loadProfiles(userId) {
  const [rows] = await query("SELECT * FROM search_profiles WHERE user_id = ? AND NOT is_paused ORDER BY id", [userId]);
  return rows;
}

/** Active listings, verified and newest first. days = only listings first seen in the last N days. */
async function loadCandidates(days = null) {
  const since = days ? new Date(Date.now() - days * 24 * 60 * 60 * 1000) : new Date(0);
  const [rows] = await query(
    `SELECT id, property_id, title, property_status, property_type, canonical_area, location_area, location_district,
            bedrooms, bathrooms, property_size_m2, price_etb, price_usd, furnished, images, listing_origin, is_active, first_seen
     FROM properties
     WHERE is_active = TRUE AND first_seen >= ?
     ORDER BY (listing_origin = 'verified') DESC, first_seen DESC
     LIMIT 4000`,
    [since]
  );
  return rows;
}

async function alreadySent(profileId) {
  const [rows] = await query("SELECT property_id FROM alert_deliveries WHERE search_profile_id = ?", [profileId]);
  return new Set(rows.map((r) => Number(r.property_id)));
}

function firstImage(p) {
  let list = p.images;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  const url = Array.isArray(list) ? list.find((u) => typeof u === "string" && /^https?:\/\//.test(u)) : null;
  if (!url) return null;
  return /\/api\/media\/[a-z0-9]+$/i.test(url) ? `${url}/xs` : url;
}

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function priceLine(p) {
  const etb = Number(p.price_etb);
  const usd = Number(p.price_usd);
  const rent = /rent|let/i.test(String(p.property_status || ""));
  const parts = [];
  if (etb > 0) parts.push(`ETB ${Math.round(etb).toLocaleString("en-US")}`);
  if (usd > 0) parts.push(`$${Math.round(usd).toLocaleString("en-US")}`);
  return parts.length ? `${parts.join(" · ")}${rent ? " / month" : ""}` : "Price on request";
}

function factsLine(p) {
  return [
    p.bedrooms != null ? `${p.bedrooms} bedroom${Number(p.bedrooms) === 1 ? "" : "s"}` : null,
    Number(p.property_size_m2) > 0 ? `${Math.round(Number(p.property_size_m2))} m²` : null,
    p.canonical_area || p.location_area || null
  ]
    .filter(Boolean)
    .join(" · ");
}

const { followText, followHtml } = require("./social");

function buildAlertEmail(user, items, { siteUrl = resolvePublicFrontendUrl(), welcome = false } = {}) {
  const name = (user.first_name || String(user.full_name || "").split(" ")[0] || "").trim();
  const n = items.length;
  const subject = welcome
    ? `${n} home${n === 1 ? " that matches" : "s that match"} your search on Mizan`
    : `${n} new home${n === 1 ? "" : "s"} for your search on Mizan`;
  const lead = welcome
    ? `Here ${n === 1 ? "is the listing" : `are ${n} listings`} on Mizan that match your search today. From now on we only send you new ones.`
    : `${n} new listing${n === 1 ? "" : "s"} on Mizan match${n === 1 ? "es" : ""} your search:`;
  const utm = "utm_source=alerts&utm_medium=email&utm_campaign=daily_alert";
  const link = (p) => `${siteUrl}/property/${encodeURIComponent(formatListingRef(p.id) || p.property_id)}?${utm}`;
  const offUrl = `${apiBase()}/api/p1/alerts/unsubscribe?u=${user.id}&t=${unsubscribeToken(user.id)}`;
  const manageUrl = `${siteUrl}/account?${utm}`;

  const text = [
    name ? `Hello ${name},` : "Hello,",
    "",
    lead,
    "",
    ...items.flatMap(({ property: p }) => [`- ${p.title}`, `  ${priceLine(p)} · ${factsLine(p)}`, `  ${link(p)}`, ""]),
    `Change your search: ${manageUrl}`,
    `Stop these emails: ${offUrl}`,
    "",
    followText(),
    "Mizan · mmizan.com"
  ].join("\n");

  const cards = items
    .map(({ property: p }) => {
      const img = firstImage(p);
      return `<tr><td style="padding:0 0 16px">
  <a href="${esc(link(p))}" style="display:block;text-decoration:none;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
    ${img ? `<img src="${esc(img)}" width="560" alt="" style="display:block;width:100%;max-width:560px;height:auto;border:0">` : ""}
    <div style="padding:12px 14px">
      <div style="font-size:16px;font-weight:700;line-height:1.3">${esc(p.title)}</div>
      <div style="margin-top:4px;font-size:15px;font-weight:700;color:#1d4ed8">${esc(priceLine(p))}</div>
      <div style="margin-top:2px;font-size:13px;color:#475569">${esc(factsLine(p))}${p.listing_origin === "verified" ? " · ✔ Verified" : ""}</div>
    </div>
  </a>
</td></tr>`;
    })
    .join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:20px">
<tr><td style="padding:0 0 12px;font-size:20px;font-weight:700;color:#0b1f4d">Mizan</td></tr>
<tr><td style="padding:0 0 16px;font-size:15px;color:#0f172a">${name ? `Hello ${esc(name)},<br>` : ""}${esc(lead)}</td></tr>
${cards}
<tr><td style="padding:8px 0 0;font-size:13px;color:#475569">
  <a href="${esc(manageUrl)}" style="color:#1d4ed8">Change your search</a> ·
  <a href="${esc(offUrl)}" style="color:#475569">Stop these emails</a>
</td></tr>
<tr><td style="padding:14px 0 0;font-size:14px;color:#0f172a;border-top:1px solid #e2e8f0">${followHtml()}</td></tr>
</table>
<div style="padding:12px;font-size:12px;color:#94a3b8">Mizan · mmizan.com · You get this email because you asked for matching listings by email.</div>
</td></tr></table></body></html>`;

  return {
    subject,
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${offUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "X-Mizan-Notification": "alert",
      "Auto-Submitted": "auto-generated"
    }
  };
}

/**
 * Matches for one user across their saved searches, verified/newest first, deduped by listing.
 * A search that never got an email yet starts with the best current matches from all active listings
 * (welcome email), after that only listings first seen within the lookback window.
 */
async function matchesForUser(user, candidates, { includeSent = false, etbPerUsd = getEtbPerUsd(), pool = null } = {}) {
  const profiles = await loadProfiles(user.id);
  const seen = new Set();
  const items = [];
  let welcome = false;
  for (const profile of profiles) {
    const sent = includeSent ? new Set() : await alreadySent(profile.id);
    const firstTime = !includeSent && sent.size === 0 && Array.isArray(pool);
    if (firstTime) welcome = true;
    for (const property of firstTime ? pool : candidates) {
      const pid = Number(property.id);
      if (seen.has(pid) || sent.has(pid)) continue;
      if (matchListing(profile, property, { etbPerUsd }).ok) {
        seen.add(pid);
        items.push({ profile, property });
      }
    }
  }
  return { profiles, items: items.slice(0, MAX_PER_EMAIL()), welcome };
}

/**
 * Run the daily alert job.
 * @param {{ dryRun?: boolean, userId?: number, force?: boolean }} opts
 */
async function runAlerts({ dryRun = false, userId = null, force = false } = {}) {
  const today = new Date().toISOString().slice(0, 10);
  if (!dryRun && !userId && !force) {
    const [claimed] = await query(
      "INSERT INTO alert_runs (run_date) VALUES (?) ON CONFLICT (run_date) DO NOTHING RETURNING run_date",
      [today]
    );
    if (!claimed.length) return { skipped: "already_ran_today" };
  }
  const pool = await loadCandidates(null);
  const since = Date.now() - LOOKBACK_DAYS() * 24 * 60 * 60 * 1000;
  const candidates = pool.filter((p) => p.first_seen && new Date(p.first_seen).getTime() >= since);
  const recipients = await loadRecipients({ userId });
  const summary = { candidates: candidates.length, recipients: recipients.length, emailed: 0, listings: 0, failed: 0, empty: 0 };
  const preview = [];

  for (const user of recipients) {
    const { items, welcome } = await matchesForUser(user, candidates, { pool });
    if (!items.length) {
      summary.empty += 1;
      continue;
    }
    if (dryRun) {
      preview.push({ userId: user.id, listings: items.map((i) => formatListingRef(i.property.id)) });
      continue;
    }
    const mail = buildAlertEmail(user, items, { welcome });
    const res = await sendMail({
      to: user.email,
      from: process.env.MAIL_FROM || `Mizan <${PUBLIC_MAILBOX}>`,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      headers: mail.headers
    });
    if (!res.ok) {
      summary.failed += 1;
      console.warn("[alerts] email failed for user", user.id, res.reason);
      continue;
    }
    summary.emailed += 1;
    summary.listings += items.length;
    for (const { profile, property } of items) {
      await query(
        "INSERT INTO alert_deliveries (user_id, search_profile_id, property_id, channel) VALUES (?, ?, ?, 'email') ON CONFLICT DO NOTHING",
        [user.id, profile.id, property.id]
      );
    }
  }

  if (!dryRun && !userId && !force) {
    await query("UPDATE alert_runs SET finished_at = NOW(), summary = ? WHERE run_date = ?", [JSON.stringify(summary), today]);
  }
  return dryRun ? { ...summary, preview } : summary;
}

/** Daily at ALERT_HOUR_UTC (default 4 = 07:00 Addis). Checks every 15 minutes; alert_runs makes it run once per day across restarts. */
function startAlertScheduler() {
  if (!alertsEnabled()) return null;
  const hour = Number(process.env.ALERT_HOUR_UTC ?? 4);
  const tick = async () => {
    try {
      if (new Date().getUTCHours() !== hour) return;
      const result = await runAlerts();
      if (!result.skipped) console.log("[alerts] daily run", JSON.stringify(result));
    } catch (e) {
      console.warn("[alerts] run failed:", e?.message || e);
    }
  };
  const id = setInterval(tick, 15 * 60 * 1000);
  id.unref?.();
  setTimeout(tick, 30 * 1000).unref?.();
  return id;
}

module.exports = {
  alertsEnabled,
  runAlerts,
  startAlertScheduler,
  buildAlertEmail,
  matchesForUser,
  loadCandidates,
  unsubscribeToken,
  verifyUnsubscribe
};

// Alerts v1: does a listing match a seeker's saved search?
// Pure functions, no DB access — unit-tested in alertMatcher.test.js.
const { resolveCanonicalArea } = require("./canonicalAreas");

function norm(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function listingMode(property) {
  const s = norm(property.property_status);
  if (/\bsale\b|\bsell\b|\bbuy\b/.test(s)) return "buy";
  if (/\brent\b|\blet\b|\blease\b/.test(s)) return "rent";
  return null;
}

/** Seeker type keys: apartment, house_villa, condominium, studio, commercial. */
function listingTypeKey(property) {
  const t = norm(`${property.property_type || ""} ${property.title || ""}`);
  if (/\bcondo(minium)?s?\b/.test(t)) return "condominium";
  if (/\bstudio\b/.test(t)) return "studio";
  if (/\b(office|shop|store|warehouse|commercial|retail|building for|hotel|restaurant|cafe|showroom)\b/.test(t)) return "commercial";
  if (/\b(villa|house|g ?\+ ?\d|townhouse|compound|bungalow)\b/.test(t)) return "house_villa";
  if (/\b(apartment|apartments|flat|penthouse|duplex|unit|units|room)\b/.test(t)) return "apartment";
  return null;
}

function listingArea(property) {
  return property.canonical_area || resolveCanonicalArea(property) || null;
}

function priceIn(property, currency, etbPerUsd) {
  const etb = Number(property.price_etb);
  const usd = Number(property.price_usd);
  if (currency === "USD") {
    if (Number.isFinite(usd) && usd > 0) return usd;
    if (Number.isFinite(etb) && etb > 0 && etbPerUsd > 0) return etb / etbPerUsd;
    return null;
  }
  if (Number.isFinite(etb) && etb > 0) return etb;
  if (Number.isFinite(usd) && usd > 0 && etbPerUsd > 0) return usd * etbPerUsd;
  return null;
}

const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

/**
 * @returns {{ ok: boolean, reason?: string }}
 */
function matchListing(profile, property, { etbPerUsd = 155 } = {}) {
  if (!profile || !property) return { ok: false, reason: "missing" };
  if (property.is_active === false) return { ok: false, reason: "inactive" };

  const mode = listingMode(property);
  if (profile.mode && mode && mode !== profile.mode) return { ok: false, reason: "mode" };
  if (profile.mode && !mode) return { ok: false, reason: "mode_unknown" };

  const types = profile.property_types || [];
  if (types.length) {
    const key = listingTypeKey(property);
    if (!key || !types.includes(key)) return { ok: false, reason: "type" };
  }

  const areas = (profile.areas || []).map(norm);
  if (areas.length) {
    const area = norm(listingArea(property));
    if (!area || !areas.includes(area)) return { ok: false, reason: "area" };
  }

  const bMin = num(profile.bedrooms_min);
  const bMax = num(profile.bedrooms_max);
  if (bMin != null || bMax != null) {
    const beds = num(property.bedrooms);
    if (beds == null) return { ok: false, reason: "bedrooms_unknown" };
    if (bMin != null && beds < bMin) return { ok: false, reason: "bedrooms" };
    if (bMax != null && beds > bMax) return { ok: false, reason: "bedrooms" };
  }

  const pMin = num(profile.budget_min);
  const pMax = num(profile.budget_max);
  if (pMin != null || pMax != null) {
    const price = priceIn(property, profile.currency || "ETB", etbPerUsd);
    if (price == null) return { ok: false, reason: "price_unknown" };
    if (pMin != null && price < pMin) return { ok: false, reason: "budget" };
    if (pMax != null && price > pMax) return { ok: false, reason: "budget" };
  }

  // Furnishing: only exclude when the listing clearly says the opposite (most listings don't say).
  if (profile.furnishing === "furnished" && property.furnished === false) return { ok: false, reason: "furnishing" };
  if (profile.furnishing === "unfurnished" && property.furnished === true) return { ok: false, reason: "furnishing" };

  return { ok: true };
}

module.exports = { matchListing, listingMode, listingTypeKey, listingArea, priceIn };

const { normalizeRole } = require("../constants/roles");
const { cleanTitle } = require("./cleanTitle");
const { sanitizeListingImages } = require("./sanitizeListingImages");
const { formatListingRef } = require("./listingRef");
const { normalizeListingFacts } = require("./listingFacts");

const EPM_EDIT_EMAIL = "property@epmglobal.com";

function canEditThirdPartyListings(email) {
  return String(email || "").trim().toLowerCase() === EPM_EDIT_EMAIL;
}

function canUserEditListing(user, row) {
  if (!user || !row) return false;
  const role = normalizeRole(user.role);
  if (role === "ADMIN") return true;
  if (Number(row.owner_id) === Number(user.id)) return true;
  if (role !== "AGENCY_BROKER") return false;
  if (canEditThirdPartyListings(user.email) && row.source_website === "just.property") return true;
  return false;
}

const MENTIONED_AMENITIES = [
  ["Gym", /\bgym\b/i],
  ["Spa", /\bspa\b/i],
  ["Swimming pool", /\bswimming pool\b|\bpool\b/i],
  ["Generator", /\bgenerator\b/i],
  ["Backup water", /\bbackup water\b/i],
  ["24h security", /\b24\s*\/?\s*7\b|\b24h security\b/i]
];

function cleanListingDescription(text) {
  if (!text) return text;
  let s = String(text);
  s = s.replace(/\s*web\s*ref\.?\s*[A-Za-z]{0,4}\d+\s*/gi, " ");
  s = s.replace(/\s{2,}/g, " ");
  s = s.replace(/\s+([.,])/g, "$1");
  return s.trim();
}

function withMentionedAmenities(features, description) {
  const list = Array.isArray(features) ? [...features] : [];
  const blob = String(description || "");
  if (!blob) return list;
  const have = new Set(list.map((item) => String(item).toLowerCase()));
  for (const [label, pattern] of MENTIONED_AMENITIES) {
    if (have.has(label.toLowerCase())) continue;
    if (label === "Swimming pool" && (have.has("pool") || have.has("swimming pool"))) continue;
    if (!pattern.test(blob)) continue;
    list.push(label);
    have.add(label.toLowerCase());
  }
  return list;
}

function resolveDescriptionOriginal(row) {
  const original = row?.description_original ?? row?.description ?? null;
  if (original == null) return null;
  const text = cleanListingDescription(String(original).trim());
  return text || null;
}

function resolveDescriptionSummary(row) {
  const summary = row?.description_summary ?? null;
  if (summary == null) return null;
  const text = String(summary).trim();
  return text || null;
}

function isInAddisBounds(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la === 0 && lo === 0) return false;
  return la >= 8.75 && la <= 9.15 && lo >= 38.55 && lo <= 39.05;
}

const WRONG_CITY_RE = /dire\s*dawa|hawassa|bahir\s*dar|mekelle|gondar|adama|jimma|harar|jijiga/i;

function sanitizeMapFields(row) {
  if (!isInAddisBounds(row.latitude, row.longitude)) {
    row.latitude = null;
    row.longitude = null;
  }
  if (row.google_maps_url && WRONG_CITY_RE.test(String(row.google_maps_url))) {
    row.google_maps_url = null;
  }
  return row;
}

/**
 * RBAC: only ADMIN receives description_summary in API responses.
 * All clients receive the original text via `description` (and description_original).
 * Authenticated brokers/admins get `can_edit` for assigned (or EPM JP) listings.
 */
function sanitizePropertyForClient(row, user) {
  if (!row) return row;
  const out = { ...row };
  const original = resolveDescriptionOriginal(out);
  const summary = resolveDescriptionSummary(out);
  const isAdmin = user && normalizeRole(user.role) === "ADMIN";

  out.description_original = original;
  out.description = original;

  if (out.title) {
    out.title = cleanTitle(out.title) || out.title;
  }

  // Area / furnished truth before clients compute PPS (JP3087205, JP3171895, JP3077843).
  const facts = normalizeListingFacts({
    ...out,
    description: original,
    description_original: original
  });
  out.property_size_m2 = facts.property_size_m2;
  out.land_area_m2 = facts.land_area_m2;
  out.furnished = facts.furnished;
  out.features = withMentionedAmenities(Array.isArray(facts.features) ? facts.features : [], original);
  if (!facts.quality.pps_eligible && out.price_per_sqm_usd != null) {
    // Prefer no $/m² over a misleading plot-as-living figure.
    out.price_per_sqm_usd = null;
  }
  if (isAdmin) {
    out.listing_quality = facts.quality;
  }

  out.images = sanitizeListingImages(out.images, {
    title: out.title || row.title,
    area: out.canonical_area || out.location_area || row.canonical_area || row.location_area
  });
  out.can_edit = canUserEditListing(user, row);
  out.listing_ref = formatListingRef(row.id);

  // Don't leak owner_id to anonymous clients.
  if (!user) {
    delete out.owner_id;
  }

  if (isAdmin) {
    out.description_summary = summary;
  } else {
    delete out.description_summary;
  }

  return sanitizeMapFields(out);
}

module.exports = {
  resolveDescriptionOriginal,
  resolveDescriptionSummary,
  sanitizePropertyForClient,
  canUserEditListing
};

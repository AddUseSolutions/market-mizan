/** Shared listing-fact cleanup (areas, furnished) used by catalog, API, scrapers. */

function numOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseFeatures(raw) {
  if (Array.isArray(raw)) return raw.filter((x) => typeof x === "string" && x.trim());
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string" && x.trim()) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function isHouseLike({ propertyType = "", title = "" } = {}) {
  const blob = `${propertyType} ${title}`.toLowerCase();
  return /\bhouse\b|\bvilla\b|\btownhouse\b|\bduplex\b/.test(blob);
}

function livingEqualsLand(living, land) {
  return living != null && land != null && Math.abs(living - land) < 0.51;
}

/**
 * When a house copies the plot size into living area, PPS becomes nonsense
 * (e.g. JP3087205: 1,300 m² living = 1,300 m² land → ~$3/m²).
 * Keep land; clear living when they match.
 */
function sanitizeHouseAreas({ propertyType = "", title = "", property_size_m2, land_area_m2 } = {}) {
  let living = numOrNull(property_size_m2);
  let land = numOrNull(land_area_m2);
  const clearedEqualAreas =
    isHouseLike({ propertyType, title }) && livingEqualsLand(living, land);
  if (clearedEqualAreas) living = null;
  return {
    property_size_m2: living,
    land_area_m2: land,
    clearedEqualAreas: Boolean(clearedEqualAreas)
  };
}

/**
 * Resolve furnished from flag + features + title/description.
 * Prefer clear "furnishings" in the copy over a lone "Furnished" chip
 * (JP often labels an "Furnished Exterior" block as a feature).
 */
function resolveFurnished({
  furnished = null,
  features = [],
  title = "",
  description = "",
  description_original = ""
} = {}) {
  const titleL = String(title || "").toLowerCase();
  const descL = `${description || ""} ${description_original || ""}`.toLowerCase();
  const feats = (Array.isArray(features) ? features : [])
    .map((f) => String(f || "").trim())
    .filter(Boolean);
  const featsL = feats.map((f) => f.toLowerCase());

  const explicitUnfurn =
    /\bunfurnished\b|\bun-furnished\b|\bnot furnished\b/.test(titleL) ||
    /\bunfurnished\b|\bun-furnished\b|\bnot furnished\b/.test(descL);

  const descSaysFurnished =
    /\bpremium furnishings?\b|\bquality furnishings?\b|\bfully furnished\b|\bfurnished apartment\b|\bwith furnishings\b/.test(
      descL
    ) || (/\bfurnishings\b/.test(descL) && !/\bunfurnished\b/.test(descL));

  const featureFurnished = featsL.some((f) => f === "furnished" || f === "fully furnished");

  let source = "default_unfurnished";
  let value = false;

  // Description wins over a conflicting Unfurnished title (JP3171895).
  if (descSaysFurnished) {
    value = true;
    source = "description";
  } else if (explicitUnfurn) {
    value = false;
    source = "title_or_description_unfurnished";
  } else if (furnished === true || furnished === 1 || furnished === "1") {
    value = true;
    source = "flag";
  } else if (furnished === false || furnished === 0 || furnished === "0") {
    value = false;
    source = "flag";
  } else if (featureFurnished && /\bfurnished\b/.test(`${titleL} ${descL}`)) {
    // Lone "Furnished" chip is weak without matching copy.
    value = true;
    source = "feature_and_copy";
  }

  return { value, source };
}

function cleanFeatureList(features = [], { furnished = false } = {}) {
  return (Array.isArray(features) ? features : [])
    .map((f) => String(f || "").trim())
    .filter(Boolean)
    .filter((f) => {
      const low = f.toLowerCase();
      if (/furnished exterior/i.test(low)) return false;
      if (/^furnished$/i.test(low) && !furnished) return false;
      return true;
    });
}

/**
 * Full cleanup + quality meta for one listing row.
 * Safe to run on every API response and on scrape/repair.
 */
function normalizeListingFacts(row = {}) {
  const reasons = [];
  const areas = sanitizeHouseAreas({
    propertyType: row.property_type || row.propertyType,
    title: row.title,
    property_size_m2: row.property_size_m2,
    land_area_m2: row.land_area_m2
  });
  if (areas.clearedEqualAreas) reasons.push("living_cleared_equals_land");

  const featuresIn = parseFeatures(row.features);
  const furnishedResolved = resolveFurnished({
    furnished: row.furnished,
    features: featuresIn,
    title: row.title,
    description: row.description,
    description_original: row.description_original
  });
  const furnished = furnishedResolved.value;
  if (furnishedResolved.source === "description") reasons.push("furnished_from_description");
  if (
    (row.furnished === true || row.furnished === 1 || row.furnished === "1") !== furnished &&
    furnishedResolved.source !== "flag"
  ) {
    reasons.push("furnished_reconciled");
  }

  const features = cleanFeatureList(featuresIn, { furnished });
  if (JSON.stringify(featuresIn) !== JSON.stringify(features)) reasons.push("features_cleaned");

  const livingReliable = areas.property_size_m2 != null;
  const landReliable = areas.land_area_m2 != null;

  return {
    property_size_m2: areas.property_size_m2,
    land_area_m2: areas.land_area_m2,
    furnished,
    features,
    quality: {
      living_reliable: livingReliable,
      land_reliable: landReliable,
      /** Prefer no public PPS over a misleading figure. */
      pps_eligible: livingReliable,
      furnished_source: furnishedResolved.source,
      reasons
    }
  };
}

/** Cover-image fingerprint (JP CDN hash or path without query). */
function coverImageKey(images) {
  let list = images;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list) || !list.length) return null;
  const first = list.find((u) => typeof u === "string" && u.trim());
  if (!first) return null;
  const m = first.match(/([a-f0-9]{32})/i);
  if (m) return m[1].toLowerCase();
  return first.split("?")[0].toLowerCase();
}

function rentPriceBucket(row) {
  const usd = Number(row?.price_usd);
  if (Number.isFinite(usd) && usd > 0) return `usd:${Math.round(usd)}`;
  const etb = Number(row?.price_etb != null ? row.price_etb : row?.price);
  if (Number.isFinite(etb) && etb > 0) return `etb:${Math.round(etb)}`;
  return null;
}

/**
 * Soft near-dup signal (JP3171895 vs JP3171928): same cover + same rent.
 * Never auto-merge — twin units in one compound are common.
 */
function nearDuplicateKey(row) {
  const cover = coverImageKey(row?.images);
  const rent = rentPriceBucket(row);
  if (!cover || !rent) return null;
  return `cover_rent:${cover}|${rent}`;
}

module.exports = {
  numOrNull,
  parseFeatures,
  isHouseLike,
  sanitizeHouseAreas,
  resolveFurnished,
  cleanFeatureList,
  normalizeListingFacts,
  coverImageKey,
  nearDuplicateKey
};

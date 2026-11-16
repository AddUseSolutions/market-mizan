/** Shared listing-fact cleanup (areas, furnished) used by catalog corrections + filters. */

function numOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * When a house copies the plot size into living area, PPS becomes nonsense
 * (e.g. JP3087205: 1,300 m² living = 1,300 m² land → ~$3/m²).
 * Keep land; clear living when they match.
 */
function sanitizeHouseAreas({ propertyType = "", title = "", property_size_m2, land_area_m2 } = {}) {
  let living = numOrNull(property_size_m2);
  let land = numOrNull(land_area_m2);
  const blob = `${propertyType} ${title}`.toLowerCase();
  const isHouse = /\bhouse\b|\bvilla\b|\btownhouse\b|\bduplex\b/.test(blob);
  if (isHouse && living != null && land != null && Math.abs(living - land) < 0.51) {
    living = null;
  }
  return { property_size_m2: living, land_area_m2: land };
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

  // Description wins over a conflicting Unfurnished title (JP3171895).
  if (descSaysFurnished) return true;
  if (explicitUnfurn) return false;
  // Trust an explicit boolean from the source when present.
  if (furnished === true || furnished === 1 || furnished === "1") return true;
  if (furnished === false || furnished === 0 || furnished === "0") return false;
  // A lone "Furnished" chip is weak (JP often labels an Exterior block as that).
  if (featureFurnished && /\bfurnished\b/.test(`${titleL} ${descL}`)) return true;
  return false;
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

module.exports = {
  sanitizeHouseAreas,
  resolveFurnished,
  cleanFeatureList
};

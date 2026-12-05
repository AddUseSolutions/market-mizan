const MIN_PPS_USD = 1;
const MAX_PPS_RENT_USD = 50;

export function isRentalListing(property) {
  const status = String(property?.property_status || "").toLowerCase();
  const mode = String(property?.listing_mode || "").toLowerCase();
  return (
    status.includes("rent") ||
    status.includes("to let") ||
    status.includes("to-let") ||
    mode === "for_rent"
  );
}

/** Hide obvious scraper/parse errors (e.g. $14 sale listings). */
export function hasPlausiblePrice(property) {
  const usd = property?.price_usd != null ? Number(property.price_usd) : Number(property?.price);
  const etb = property?.price_etb != null ? Number(property.price_etb) : Number(property?.price);
  if (isRentalListing(property)) {
    return (Number.isFinite(usd) && usd >= 80) || (Number.isFinite(etb) && etb >= 8000);
  }
  return (Number.isFinite(usd) && usd >= 8000) || (Number.isFinite(etb) && etb >= 500000);
}

const INTEGER_FORMAT = { maximumFractionDigits: 0, minimumFractionDigits: 0 };

function rentalPeriodSuffix(rental) {
  return rental ? " / monthly rent" : "";
}

function formatUsdAmount(usd, { rental = false } = {}) {
  if (!Number.isFinite(usd) || usd <= 0) return null;
  const suffix = rentalPeriodSuffix(rental);
  return `$${Math.round(usd).toLocaleString("en-US", INTEGER_FORMAT)}${suffix}`;
}

function formatEtbAmount(etb, { rental = false } = {}) {
  if (!Number.isFinite(etb) || etb <= 0) return null;
  const suffix = rentalPeriodSuffix(rental);
  return `ETB ${Math.round(etb).toLocaleString("en-US", INTEGER_FORMAT)}${suffix}`;
}

/** ETB + USD lines for stacked display (no parentheses). */
export function getPriceLines(property, { onRequestLabel = "Price on request" } = {}) {
  if (!hasPlausiblePrice(property)) {
    return { onRequest: true, label: onRequestLabel };
  }

  const rental = isRentalListing(property);
  const etb = property?.price_etb != null ? Number(property.price_etb) : Number(property?.price);
  const usd = property?.price_usd != null ? Number(property.price_usd) : null;

  return {
    onRequest: false,
    etb: formatEtbAmount(etb, { rental }),
    usd: formatUsdAmount(usd, { rental })
  };
}

/** Plain-text fallback (ETB line, then USD line). */
export function formatDisplayPrice(property, { onRequestLabel = "Price on request" } = {}) {
  const lines = getPriceLines(property, { onRequestLabel });
  if (lines.onRequest) return onRequestLabel;
  if (lines.etb && lines.usd) return `${lines.etb}\n${lines.usd}`;
  return lines.etb || lines.usd || onRequestLabel;
}

export function formatUsdPrice(property, options) {
  return formatDisplayPrice(property, options);
}

export function formatEtbSecondary(property) {
  const lines = getPriceLines(property);
  return lines.usd || null;
}

function isHouseLike(property) {
  const blob = `${property?.property_type || ""} ${property?.title || ""}`.toLowerCase();
  return /\bhouse\b|\bvilla\b|\btownhouse\b|\bduplex\b/.test(blob);
}

/**
 * Floor m². House + living≈land → unknown
 * (JP3087205 copied the plot into floor size).
 * A plot-only house is not given a fake floor size here.
 */
export function livingAreaM2(property) {
  const living = Number(property?.property_size_m2);
  const land = Number(property?.land_area_m2);
  const livingOk = Number.isFinite(living) && living > 0 ? living : null;
  const landOk = Number.isFinite(land) && land > 0 ? land : null;
  if (isHouseLike(property) && livingOk != null && landOk != null && Math.abs(livingOk - landOk) < 0.51) {
    return null;
  }
  return livingOk;
}

const MIN_PPS_HOUSE_RENT_USD = 8;

/**
 * Area used for public PPS.
 * Apartment rent: floor only.
 * House rent: floor when it differs from the plot, otherwise the plot.
 * House sale: plot preferred.
 */
export function areaM2ForPricing(property) {
  const rental = isRentalListing(property);
  const living = livingAreaM2(property);
  const land = Number(property?.land_area_m2);
  const landOk = Number.isFinite(land) && land > 0 ? land : null;
  if (rental && isHouseLike(property)) return living || landOk;
  if (rental) return living;
  if (isHouseLike(property)) return landOk || living;
  return living || landOk;
}

export function pricePerSqm(property) {
  if (!hasPlausiblePrice(property)) return null;
  const usd = property?.price_usd != null ? Number(property.price_usd) : null;
  const size = areaM2ForPricing(property);
  if (!Number.isFinite(usd) || !Number.isFinite(size) || size <= 0) return null;
  const pps = usd / size;
  if (isRentalListing(property) && isHouseLike(property)) {
    if (pps < MIN_PPS_HOUSE_RENT_USD || pps > MAX_PPS_RENT_USD) return null;
    return Math.round(pps);
  }
  if (!(pps > MIN_PPS_USD)) return null;
  if (isRentalListing(property) && pps > MAX_PPS_RENT_USD) return null;
  return Math.round(pps);
}

export function formatPricePerSqm(property) {
  if (!hasPlausiblePrice(property)) return null;
  const size = areaM2ForPricing(property);
  if (!Number.isFinite(size) || size <= 0) return null;

  const etb = property?.price_etb != null ? Number(property.price_etb) : Number(property?.price);
  const usdPps = pricePerSqm(property);
  if (usdPps == null) return null;
  const etbPps = Number.isFinite(etb) && etb > 0 ? Math.round(etb / size) : null;

  if (etbPps != null && usdPps != null) {
    return `ETB ${etbPps.toLocaleString("en-US", INTEGER_FORMAT)}/m²\n$${usdPps.toLocaleString("en-US", INTEGER_FORMAT)}/m²`;
  }
  if (etbPps != null) return `ETB ${etbPps.toLocaleString("en-US", INTEGER_FORMAT)}/m²`;
  if (usdPps != null) return `$${usdPps.toLocaleString("en-US", INTEGER_FORMAT)}/m²`;
  return null;
}

export function formatLivingArea(property, { unit = "m²" } = {}) {
  const size = livingAreaM2(property);
  if (!Number.isFinite(size) || size <= 0) return null;
  const rounded = Math.round(size).toLocaleString("en-US", INTEGER_FORMAT);
  return unit ? `${rounded} ${unit}` : rounded;
}

export function isVerifiedListing(property) {
  const source = String(property?.source_website || property?.source_name || "").toLowerCase();
  if (source.includes("hoblen")) return false;
  return String(property?.verification_status || "").toLowerCase() === "verified";
}

export function formatSyncedShort(iso) {
  if (!iso) return null;
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return null;
  }
}

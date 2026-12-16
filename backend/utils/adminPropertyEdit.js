// Admin inline edit of a live listing (detail page "Edit" mode).
// Partial update: only fields present in the body change. Admin edits go live immediately;
// owners keep using the revision flow (submissionEdit.submitListingRevision).
const { query, dialect } = require("../db/connection");
const { clampString } = require("./sanitize");
const { isCanonicalArea } = require("./canonicalAreas");
const { getEtbPerUsd, todayIsoDate, etbToUsd, validateListingPriceInput } = require("./fxRate");
const { computePricePerSqmUsd } = require("./hmlo");
const { insertPriceHistory } = require("./priceHistory");
const { parseListingRef } = require("./listingRef");

function has(body, key) {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function numOrNull(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function fail(message) {
  return { ok: false, message };
}

/**
 * Validate an inline edit against the current row. Returns { ok, fields } where
 * fields only holds columns that actually change.
 */
function normalizeAdminEdit(body = {}, existing = {}, { etbPerUsd = getEtbPerUsd() } = {}) {
  const out = {};

  if (has(body, "title")) {
    const title = clampString(body.title, 255);
    if (!title) return fail("Title can't be empty.");
    out.title = title;
  }

  if (has(body, "listingMode")) {
    const mode = String(body.listingMode || "");
    if (!["for_rent", "for_sale"].includes(mode)) return fail("Choose for rent or for sale.");
    out.property_status = mode === "for_sale" ? "For Sale" : "For Rent";
  }

  if (has(body, "propertyType")) {
    const type = clampString(body.propertyType, 80);
    if (!type) return fail("Property type can't be empty.");
    out.property_type = type;
  }

  for (const [key, col, max] of [
    ["bedrooms", "bedrooms", 30],
    ["bathrooms", "bathrooms", 30],
    ["floor", "floor", 200],
    ["garage", "garage", 50]
  ]) {
    if (!has(body, key)) continue;
    const n = numOrNull(body[key]);
    if (Number.isNaN(n) || (n != null && (n < 0 || n > max || !Number.isInteger(n)))) {
      return fail(`${key[0].toUpperCase()}${key.slice(1)} must be a whole number between 0 and ${max}.`);
    }
    out[col] = n;
  }

  for (const [key, col] of [
    ["sizeM2", "property_size_m2"],
    ["landAreaM2", "land_area_m2"]
  ]) {
    if (!has(body, key)) continue;
    const n = numOrNull(body[key]);
    if (Number.isNaN(n) || (n != null && n <= 0)) return fail("Areas must be positive numbers (m²).");
    if (col === "property_size_m2" && n != null && n > 5000) {
      return fail("Living size looks too large. Check the m² value.");
    }
    out[col] = n;
  }

  if (has(body, "furnished")) {
    out.furnished = body.furnished == null ? null : Boolean(body.furnished);
  }

  if (has(body, "description")) {
    const text = clampString(body.description, 8000);
    out.description = text || null;
    out.description_original = text || null;
  }

  if (has(body, "features")) {
    const list = (Array.isArray(body.features) ? body.features : String(body.features || "").split(/\n|,/))
      .map((f) => clampString(String(f).trim(), 80))
      .filter(Boolean);
    out.features = JSON.stringify([...new Set(list)].slice(0, 40));
  }

  if (has(body, "locationArea")) {
    const area = clampString(body.locationArea, 255);
    if (!area || !isCanonicalArea(area)) return fail("Please choose a valid Addis sub-city.");
    out.location_area = area;
    out.canonical_area = area;
  }
  if (has(body, "locationDistrict")) out.location_district = clampString(body.locationDistrict, 255) || null;
  if (has(body, "locationCity")) out.location_city = clampString(body.locationCity, 100) || "Addis Ababa";

  const status = out.property_status || existing.property_status;
  let priceChanged = false;
  if (has(body, "priceEtb")) {
    const etb = numOrNull(body.priceEtb);
    const check = validateListingPriceInput({ priceEtb: etb, propertyStatus: status });
    if (!check.ok) return fail(check.message);
    if (Number(existing.price_etb) !== etb) {
      priceChanged = true;
      out.price = etb;
      out.price_etb = etb;
      out.price_usd = etbToUsd(etb, etbPerUsd);
      out.fx_rate_etb_usd = etbPerUsd;
      out.fx_rate_date = todayIsoDate();
      out.currency = "ETB";
    }
  } else if (out.property_status && existing.price_etb != null) {
    const check = validateListingPriceInput({ priceEtb: existing.price_etb, propertyStatus: status });
    if (!check.ok) return fail(`${check.message} (price must match the new status)`);
  }

  if (priceChanged || has(out, "property_size_m2")) {
    out.price_per_sqm_usd = computePricePerSqmUsd({
      price_usd: has(out, "price_usd") ? out.price_usd : existing.price_usd,
      property_size_m2: has(out, "property_size_m2") ? out.property_size_m2 : existing.property_size_m2
    });
  }

  return { ok: true, fields: out, priceChanged };
}

async function findProperty(idOrRef) {
  const raw = String(idOrRef || "").trim();
  const refId = parseListingRef(raw);
  const [rows] = refId
    ? await query("SELECT * FROM properties WHERE id = ? OR property_id = ? LIMIT 1", [refId, raw])
    : await query("SELECT * FROM properties WHERE property_id = ? LIMIT 1", [raw]);
  return rows[0] || null;
}

async function applyAdminEdit(idOrRef, body) {
  const existing = await findProperty(idOrRef);
  if (!existing) {
    const err = new Error("Listing not found.");
    err.status = 404;
    throw err;
  }
  const result = normalizeAdminEdit(body || {}, existing);
  if (!result.ok) {
    const err = new Error(result.message);
    err.status = 400;
    throw err;
  }
  const cols = Object.keys(result.fields);
  if (!cols.length) return { propertyId: existing.property_id, changed: [] };
  const sets = cols.map((c) => (c === "features" && dialect === "postgres" ? `${c} = CAST(? AS jsonb)` : `${c} = ?`));
  sets.push("updated_at = NOW()");
  await query(`UPDATE properties SET ${sets.join(", ")} WHERE id = ?`, [
    ...cols.map((c) => result.fields[c]),
    existing.id
  ]);
  if (result.priceChanged) {
    await insertPriceHistory(existing.property_id, result.fields.price_etb, result.fields.price_usd).catch(() => {});
  }
  return { propertyId: existing.property_id, changed: cols };
}

module.exports = { normalizeAdminEdit, applyAdminEdit };

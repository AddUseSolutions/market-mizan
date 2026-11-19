const { query, dialect } = require("../db/connection");
const { applyUsdPricing } = require("../utils/fxRate");
const { sanitizePropertyForClient } = require("../utils/propertyResponse");
const { normalizeListingFacts } = require("../utils/listingFacts");
const { publicCatalogWhereSql } = require("../utils/listingFilters");

const LIST_COLUMNS = `
  id, property_id, source_website, source_name, detail_url, title, price, price_etb, price_usd,
  currency, property_size_m2, land_area_m2, bedrooms, bathrooms, garage, property_type, property_status,
  floor, furnished, images, latitude, longitude, location_city, location_area, location_district,
  canonical_area, verification_status, is_paid, publisher_type, owner_id, fx_rate_etb_usd, fx_rate_date,
  scraped_at, last_seen, first_seen, is_active, verified_at
`.replace(/\s+/g, " ").trim();

function enrichPartnerRow(row) {
  const facts = normalizeListingFacts(row);
  const cleaned = {
    ...row,
    property_size_m2: facts.property_size_m2,
    land_area_m2: facts.land_area_m2,
    furnished: facts.furnished,
    features: facts.features
  };
  return sanitizePropertyForClient(applyUsdPricing(cleaned), null);
}

/**
 * GET /api/partner/listings
 * Optional ?source=EPMGlobal (source_name / EPM / just.property)
 * Optional ?limit=1..200 (default 50), ?page=
 */
async function getPartnerListings(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const rawLimit = Number(req.query.limit || 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 50;
    const offset = (page - 1) * limit;

    const clauses = [publicCatalogWhereSql(dialect)];
    const params = [];
    const source = String(req.query.source || "").trim();
    if (source) {
      const s = source.toLowerCase();
      if (s === "epmglobal" || s === "epm" || s.includes("epm")) {
        clauses.push(
          `(LOWER(COALESCE(source_name, '')) LIKE '%epm%' OR LOWER(COALESCE(source_website, '')) LIKE '%just.property%')`
        );
      } else {
        clauses.push(
          "(LOWER(COALESCE(source_website, '')) = LOWER(?) OR LOWER(COALESCE(source_name, '')) = LOWER(?))"
        );
        params.push(source, source);
      }
    }

    const whereSql = `WHERE ${clauses.join(" AND ")}`;
    const orderBy =
      dialect === "postgres"
        ? "last_seen DESC NULLS LAST, id DESC"
        : "last_seen DESC, id DESC";

    const [[countRows], [rows]] = await Promise.all([
      query(`SELECT COUNT(*) as total FROM properties ${whereSql}`, params),
      query(
        `SELECT ${LIST_COLUMNS} FROM properties ${whereSql}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      )
    ]);

    const total = Number(countRows[0]?.total) || 0;
    res.json({
      ok: true,
      partner: true,
      properties: (rows || []).map(enrichPartnerRow),
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { getPartnerListings };

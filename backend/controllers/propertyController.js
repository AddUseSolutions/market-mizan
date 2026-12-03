const { query, dialect } = require("../db/connection");
const { applyUsdPricing, applyUsdPricingAsync, getEtbPerUsd, todayIsoDate, etbToUsd, validateListingPriceInput } = require("../utils/fxRate");
const { resolveOrderBy } = require("../utils/listingRank");
const { isCanonicalArea, resolveCanonicalAreaOrDefault } = require("../utils/canonicalAreas");
const { enrichWithHmlo, fetchAreaMedians, fetchAreaMediansMysql } = require("../utils/hmlo");
const { clampString, clampEmail, slugPropertyId } = require("../utils/sanitize");
const { storeUploadedFiles } = require("../utils/mediaStore");
const { sanitizePropertyForClient } = require("../utils/propertyResponse");
const { normalizeListingFacts } = require("../utils/listingFacts");
const { parseListingRef } = require("../utils/listingRef");
const {
  TYPE_GROUP_PATTERNS,
  rentalStatusSql,
  saleStatusSql,
  usdEstimateSql,
  publicCatalogWhereSql,
  developerPreviewSql,
  isDeveloperPreviewListing
} = require("../utils/listingFilters");
const { ROLES, normalizeRole } = require("../constants/roles");
const { publishVerifiedListing, sendListingApprovedEmail, sendSubmissionReceivedEmail } = require("../utils/publishListing");
const { sendMail } = require("../utils/mail");
const { invalidateDashboardStats } = require("./dashboardController");
const { getCached } = require("../utils/memoryCache");
const {
  resolveAdminNotifyEmail,
  buildSubmissionReviewEmail
} = require("../utils/submissionNotificationEmail");

let medianCache = { map: {}, at: 0 };
const LIST_CACHE_TTL_MS = 45 * 1000;

/** Slim columns for list/card views — skip long description / features blobs. */
const LIST_COLUMNS = `
  id, property_id, source_website, source_name, detail_url, title, price, price_etb, price_usd,
  currency, property_size_m2, land_area_m2, bedrooms, bathrooms, garage, property_type, property_status,
  floor, furnished, images, latitude, longitude, location_city, location_area, location_district,
  canonical_area, verification_status, is_paid, publisher_type, owner_id, fx_rate_etb_usd, fx_rate_date,
  scraped_at, last_seen, first_seen, is_active, verified_at
`.replace(/\s+/g, " ").trim();

async function getAreaMedians() {
  if (Date.now() - medianCache.at < 5 * 60 * 1000) return medianCache.map;
  const map =
    dialect === "postgres" ? await fetchAreaMedians(query) : await fetchAreaMediansMysql(query);
  medianCache = { map, at: Date.now() };
  return map;
}

function applyFactsBeforeEnrich(row) {
  if (!row) return row;
  const facts = normalizeListingFacts(row);
  return {
    ...row,
    property_size_m2: facts.property_size_m2,
    land_area_m2: facts.land_area_m2,
    furnished: facts.furnished,
    features: facts.features
  };
}

async function enrichProperty(row, areaMedians, user = null) {
  if (!row) return row;
  const priced = await applyUsdPricingAsync(applyFactsBeforeEnrich(row));
  return sanitizePropertyForClient(enrichWithHmlo(priced, areaMedians), user);
}

/** Fast path for list endpoints — no per-row FX API calls. */
function enrichPropertyList(row, areaMedians, user = null) {
  if (!row) return row;
  return sanitizePropertyForClient(enrichWithHmlo(applyUsdPricing(applyFactsBeforeEnrich(row)), areaMedians), user);
}

function resolvePriceColumn(queryParams) {
  const currency = String(queryParams?.price_currency || "usd").toLowerCase();
  if (currency === "etb") return "COALESCE(NULLIF(price_etb, 0), NULLIF(price, 0))";
  return usdEstimateSql(getEtbPerUsd());
}

function buildWhere(queryParams, options = {}) {
  const isAdmin = Boolean(options.isAdmin);
  const splitMulti = (value) =>
    String(value || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  const groups = splitMulti(queryParams.property_type_group).map((g) => String(g).toLowerCase());
  // Admin preview: Hoblen new buildings. Public catalog never includes them.
  // Selecting New Building as a non-admin yields an empty result.
  const includeDeveloperPreview = isAdmin;
  const clauses = [publicCatalogWhereSql(dialect, { includeDeveloperPreview })];
  const params = [];
  const priceCol = resolvePriceColumn(queryParams);
  const skipPriceFilter = Boolean(options.skipPriceFilter);

  if (!skipPriceFilter && queryParams.min_price) {
    clauses.push(`${priceCol} >= ?`);
    params.push(Number(queryParams.min_price));
  }
  if (!skipPriceFilter && queryParams.max_price) {
    clauses.push(`${priceCol} <= ?`);
    params.push(Number(queryParams.max_price));
  }
  if (queryParams.bedrooms) {
    clauses.push("bedrooms >= ?");
    params.push(Number(queryParams.bedrooms));
  }
  if (queryParams.bathrooms) {
    clauses.push("bathrooms >= ?");
    params.push(Number(queryParams.bathrooms));
  }

  if (queryParams.property_type) {
    const types = splitMulti(queryParams.property_type);
    if (types.length === 1) {
      clauses.push("LOWER(TRIM(property_type)) = LOWER(TRIM(?))");
      params.push(types[0]);
    } else if (types.length > 1) {
      clauses.push(`(${types.map(() => "LOWER(TRIM(property_type)) = LOWER(TRIM(?))").join(" OR ")})`);
      params.push(...types);
    }
  } else if (groups.length) {
    const groupClauses = [];
    for (const groupKey of groups) {
      if (groupKey === "residential_new_building") {
        if (!isAdmin) {
          groupClauses.push("1=0");
        } else {
          groupClauses.push(developerPreviewSql());
        }
        continue;
      }
      const patterns = TYPE_GROUP_PATTERNS[groupKey];
      if (!patterns?.length) continue;
      const orParts = patterns.map(() => "LOWER(COALESCE(property_type, '')) LIKE ?");
      groupClauses.push(`(${orParts.join(" OR ")})`);
      params.push(...patterns.map((p) => p.toLowerCase()));
    }
    if (groupClauses.length === 1) clauses.push(groupClauses[0]);
    else if (groupClauses.length > 1) clauses.push(`(${groupClauses.join(" OR ")})`);
  }
  if (queryParams.listing_mode) {
    const mode = String(queryParams.listing_mode).toLowerCase();
    if (mode === "for_rent") {
      // Status column OR title fallback (many scraped rows lost property_status).
      clauses.push(rentalStatusSql());
    } else if (mode === "for_sale") {
      clauses.push(saleStatusSql());
    }
  }
  if (queryParams.area) {
    const areas = splitMulti(queryParams.area).filter(isCanonicalArea);
    if (areas.length === 1) {
      clauses.push("TRIM(COALESCE(canonical_area, '')) = TRIM(?)");
      params.push(areas[0]);
    } else if (areas.length > 1) {
      clauses.push(`(${areas.map(() => "TRIM(COALESCE(canonical_area, '')) = TRIM(?)").join(" OR ")})`);
      params.push(...areas);
    }
  } else if (queryParams.district) {
    clauses.push("(location_area = ? OR location_district = ?)");
    params.push(queryParams.district, queryParams.district);
  }
  if (queryParams.furnished !== undefined && queryParams.furnished !== "") {
    clauses.push("furnished = ?");
    params.push(queryParams.furnished === "true");
  }
  if (queryParams.min_size) {
    clauses.push("property_size_m2 >= ?");
    params.push(Number(queryParams.min_size));
  }
  if (queryParams.max_size) {
    clauses.push("property_size_m2 <= ?");
    params.push(Number(queryParams.max_size));
  }
  if (queryParams.source) {
    clauses.push("source_website = ?");
    params.push(queryParams.source);
  }
  if (queryParams.search || queryParams.q) {
    const term = queryParams.search || queryParams.q;
    const refId = parseListingRef(term);
    if (refId) {
      clauses.push("id = ?");
      params.push(refId);
    } else {
      clauses.push(
        "(title LIKE ? OR description LIKE ? OR description_original LIKE ? OR location_district LIKE ? OR property_id LIKE ?)"
      );
      const s = `%${term}%`;
      params.push(s, s, s, s, s);
    }
  }

  return { whereSql: `WHERE ${clauses.join(" AND ")}`, params };
}

async function getProperties(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const rawLimit = Number(req.query.limit || 20);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 48) : 20;
    const offset = (page - 1) * limit;
    const isAdmin = normalizeRole(req.user?.role) === ROLES.ADMIN;
    const { whereSql, params } = buildWhere(req.query, { isAdmin });
    const sort = req.query.sort || "ranked";
    const orderBy = resolveOrderBy(sort);
    // Cards do not show HMLO — skip median percentile scan on the list hot path.
    // Cache raw rows only (RBAC fields depend on the caller).
    const cacheKey = `props-list:${sort}:${page}:${limit}:${whereSql}:${JSON.stringify(params)}`;
    const cached = await getCached(cacheKey, LIST_CACHE_TTL_MS, async () => {
      const [[countRows], [rows]] = await Promise.all([
        query(`SELECT COUNT(*) as total FROM properties ${whereSql}`, params),
        query(
          `SELECT ${LIST_COLUMNS} FROM properties ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
          [...params, limit, offset]
        )
      ]);
      const total = Number(countRows[0].total) || 0;
      return { rows, total, page, totalPages: Math.ceil(total / limit) || 1 };
    });

    res.json({
      properties: cached.rows.map((r) => enrichPropertyList(r, {}, req.user)),
      total: cached.total,
      page: cached.page,
      totalPages: cached.totalPages
    });
  } catch (error) {
    next(error);
  }
}

async function getPropertiesBatch(req, res, next) {
  try {
    const ids = [...new Set(String(req.query.ids || "").split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 3);
    if (!ids.length) return res.json({ properties: [] });
    const medians = await getAreaMedians();
    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await query(
      `SELECT * FROM properties WHERE is_active = TRUE AND property_id IN (${placeholders})`,
      ids
    );
    const byId = new Map((rows || []).map((row) => [row.property_id, row]));
    const properties = ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((row) => enrichPropertyList(row, medians, req.user));
    res.json({ properties });
  } catch (error) {
    next(error);
  }
}

async function getPropertyById(req, res, next) {
  try {
    const { property_id } = req.params;
    const medians = await getAreaMedians();
    let [rows] = await query(
      "SELECT * FROM properties WHERE property_id = ? AND is_active = TRUE LIMIT 1",
      [property_id]
    );
    const refId = rows.length ? null : parseListingRef(property_id);
    if (refId) {
      [rows] = await query("SELECT * FROM properties WHERE id = ? AND is_active = TRUE LIMIT 1", [refId]);
    }
    if (!rows.length) return res.status(404).json({ message: "Property not found" });
    const isAdmin = normalizeRole(req.user?.role) === ROLES.ADMIN;
    if (isDeveloperPreviewListing(rows[0]) && !isAdmin) {
      return res.status(404).json({ message: "Property not found" });
    }
    res.json(await enrichProperty(rows[0], medians, req.user));
  } catch (error) {
    next(error);
  }
}

async function getPriceHistory(req, res, next) {
  try {
    let propertyId = req.params.property_id;
    const refId = parseListingRef(propertyId);
    if (refId) {
      const [match] = await query("SELECT property_id FROM properties WHERE id = ? LIMIT 1", [refId]);
      if (match.length) propertyId = match[0].property_id;
    }
    const [rows] = await query(
      `SELECT price_etb, price_usd, recorded_at FROM price_history WHERE property_id = ? ORDER BY recorded_at ASC LIMIT 50`,
      [propertyId]
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
}

async function getFeatured(req, res, next) {
  try {
    const cap = 48;
    const parsed = parseInt(String(req.query.limit ?? "12"), 10);
    const limit = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, cap) : 12;
    const orderBy = resolveOrderBy("ranked");
    const { whereSql, params } = buildWhere({});
    const cacheKey = `props-featured:${limit}`;
    const rows = await getCached(cacheKey, LIST_CACHE_TTL_MS, async () => {
      const [result] = await query(
        `SELECT ${LIST_COLUMNS} FROM properties ${whereSql} ORDER BY ${orderBy} LIMIT ?`,
        [...params, limit]
      );
      return result;
    });
    res.json((rows || []).map((r) => enrichPropertyList(r, {}, req.user)));
  } catch (error) {
    next(error);
  }
}

async function submitListing(req, res, next) {
  try {
    const body = req.body || {};
    if (body.website) return res.status(201).json({ ok: true, message: "Received." });

    const title = clampString(body.title, 255);
    const type = clampString(body.propertyType, 80);
    const category = clampString(body.propertyCategory, 30);
    const listingMode = clampString(body.listingMode, 30);
    const availableFrom = clampString(body.availableFrom, 30);
    const contactName = clampString(body.contactName, 120);
    const contactEmail = clampEmail(body.contactEmail);
    const contactPhone = clampString(body.contactPhone, 40);
    const notes = clampString(body.notes, 2500);
    const aiTitle = clampString(body.aiTitleSuggestion, 500);
    const aiDescription = clampString(body.aiDescription, 2500);
    const locationArea = clampString(body.locationArea, 255);
    const locationCity = clampString(body.locationCity || "Addis Ababa", 100);
    const priceEtb = Number(body.price);
    const sizeM2 = Number(body.sizeM2);
    const landAreaM2 = body.landAreaM2 != null && body.landAreaM2 !== "" ? Number(body.landAreaM2) : null;
    const bedrooms = Number(body.bedrooms ?? body.rooms);
    const bathrooms = body.bathrooms != null && body.bathrooms !== "" ? Number(body.bathrooms) : null;
    const kitchens = body.kitchens != null && body.kitchens !== "" ? Number(body.kitchens) : null;
    const livingRooms = body.livingRooms != null && body.livingRooms !== "" ? Number(body.livingRooms) : null;
    const maidBedrooms = body.maidBedrooms != null && body.maidBedrooms !== "" ? Number(body.maidBedrooms) : null;
    const maidBathrooms = body.maidBathrooms != null && body.maidBathrooms !== "" ? Number(body.maidBathrooms) : null;
    const rooms = Number(body.rooms ?? bedrooms);
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);

    if (!title || !type || !listingMode || !availableFrom || !contactName) {
      const missing = [];
      if (!title) missing.push("title");
      if (!type) missing.push("property type");
      if (!listingMode) missing.push("listing mode");
      if (!availableFrom) missing.push("available-from date");
      if (!contactName) missing.push("contact name");
      return res.status(400).json({
        message: `Please complete: ${missing.join(", ")}.`
      });
    }
    const emailOk = Boolean(contactEmail) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail);
    if (contactEmail && !emailOk) {
      return res.status(400).json({ message: "Please enter a valid contact email, or leave it empty and give a phone number." });
    }
    if (!emailOk && !contactPhone) {
      return res.status(400).json({ message: "Please give a contact email or a phone number." });
    }
    if (!req.files?.length) {
      return res.status(400).json({ message: "Please add at least one photo." });
    }
    if (!Number.isFinite(priceEtb) || priceEtb <= 0) {
      return res.status(400).json({ message: "Price must be a valid number." });
    }
    const priceCheck = validateListingPriceInput({ priceEtb, listingMode });
    if (!priceCheck.ok) {
      return res.status(400).json({ message: priceCheck.message });
    }
    const sale = String(listingMode).toLowerCase().includes("sale");
    const sizeOk = Number.isFinite(sizeM2) && sizeM2 > 0;
    if (sale && !sizeOk) {
      return res.status(400).json({ message: "Sale listings need a unit size in m²." });
    }
    const sizeValue = sizeOk ? sizeM2 : null;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return res.status(400).json({ message: "Please pin a valid location on the map." });
    }
    if (!locationArea || !isCanonicalArea(locationArea)) {
      return res.status(400).json({ message: "Please select a valid sub-city area." });
    }

    const etbPerUsd = getEtbPerUsd();
    const fxDate = todayIsoDate();
    const priceUsd = etbToUsd(priceEtb, etbPerUsd);
    let imageUrls;
    try {
      imageUrls = await storeUploadedFiles(req.files);
    } catch (imageErr) {
      return res.status(400).json({ message: `One of the photos could not be processed (${imageErr.message}). Try another photo.` });
    }
    const imagesJson = JSON.stringify(imageUrls);

    const descriptionOriginal = notes || null;
    const { stripLocationFromSummary } = require("../utils/openaiHelper");
    const descriptionSummary = aiDescription ? stripLocationFromSummary(aiDescription) : null;

    const submissionPayload = {
      title,
      listing_mode: listingMode,
      property_type: type,
      property_category: category || null,
      price: priceEtb,
      size_m2: sizeValue,
      land_area_m2: landAreaM2,
      rooms,
      bedrooms,
      bathrooms,
      kitchens,
      living_rooms: livingRooms,
      maid_bedrooms: maidBedrooms,
      maid_bathrooms: maidBathrooms,
      available_from: availableFrom,
      contact_name: contactName,
      contact_email: contactEmail,
      contact_phone: contactPhone || null,
      latitude,
      longitude,
      notes: notes || null,
      price_etb: priceEtb,
      price_usd: priceUsd,
      fx_rate_etb_usd: etbPerUsd,
      fx_rate_date: fxDate,
      ai_title_suggestion: aiTitle || null,
      ai_description: aiDescription || null,
      description_original: descriptionOriginal,
      description_summary: descriptionSummary,
      location_area: locationArea,
      location_city: locationCity,
      images: imageUrls,
      features: String(body.amenities || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12)
    };

    let autoPublished = false;
    let propertyId = null;
    const userRole = normalizeRole(req.user?.role);
    if (userRole === ROLES.AGENCY_BROKER && req.user?.id) {
      const [profileRows] = await query(
        "SELECT auto_verify_listings, agency_name, short_name FROM agency_profiles WHERE user_id = ? LIMIT 1",
        [req.user.id]
      );
      if (profileRows[0]?.auto_verify_listings) {
        const brokerSource =
          String(profileRows[0]?.short_name || "").trim() ||
          String(profileRows[0]?.agency_name || "").trim() ||
          "Broker";
        try {
          propertyId = await publishVerifiedListing(submissionPayload, {
            ownerId: req.user.id,
            publisherType: "broker",
            isPaid: true,
            sourceName: brokerSource
          });
          autoPublished = true;
        } catch (publishErr) {
          if (publishErr.status === 400) {
            return res.status(400).json({ message: publishErr.message });
          }
          throw publishErr;
        }
      }
    }

    const insertSql = `INSERT INTO listing_submissions
       (title, listing_mode, property_type, property_category, price, size_m2, land_area_m2,
        rooms, bedrooms, bathrooms, kitchens, living_rooms, maid_bedrooms, maid_bathrooms,
        available_from, contact_name, contact_email, contact_phone, latitude, longitude, notes,
        price_etb, price_usd, fx_rate_etb_usd, fx_rate_date, ai_title_suggestion, ai_description,
        description_original, description_summary,
        location_area, location_city, images, features, status, published_property_id, reviewed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${autoPublished ? "NOW()" : "NULL"})`;
    const insertParams = [
      title, listingMode, type, category || null, priceEtb, sizeValue, landAreaM2,
      rooms, bedrooms, bathrooms, kitchens, livingRooms, maidBedrooms, maidBathrooms,
      availableFrom, contactName, contactEmail, contactPhone || null, latitude, longitude, notes || null,
      priceEtb, priceUsd, etbPerUsd, fxDate, aiTitle || null, aiDescription || null,
      descriptionOriginal, descriptionSummary,
      locationArea || null, locationCity, imagesJson, JSON.stringify(submissionPayload.features),
      autoPublished ? "published" : "pending",
      propertyId
    ];

    let submissionId = null;
    if (dialect === "postgres") {
      const [rows] = await query(`${insertSql} RETURNING id`, insertParams);
      submissionId = rows[0]?.id ?? null;
    } else {
      const [result] = await query(insertSql, insertParams);
      submissionId = result?.insertId ?? null;
    }

    invalidateDashboardStats();

    let confirmation = null;
    if (!autoPublished && submissionId) {
      const submissionSummary = {
        id: submissionId,
        title,
        listing_mode: listingMode,
        property_type: type,
        location_area: locationArea,
        location_city: locationCity,
        price_etb: priceEtb,
        price_usd: priceUsd,
        price: priceEtb,
        contact_name: contactName,
        contact_email: contactEmail,
        contact_phone: contactPhone || null
      };
      const emailContent = buildSubmissionReviewEmail(submissionSummary);
      const [mailResult, confirmationResult] = await Promise.all([
        sendMail({
          to: resolveAdminNotifyEmail(),
          subject: emailContent.subject,
          text: emailContent.text,
          html: emailContent.html
        }),
        sendSubmissionReceivedEmail(submissionSummary, submissionId, imageUrls.length)
      ]);
      if (!mailResult.ok) {
        console.warn("Listing submission saved but admin email failed:", mailResult.reason);
      }
      confirmation = confirmationResult;
    }

    if (autoPublished) {
      await sendListingApprovedEmail(
        { title, contact_name: contactName, contact_email: contactEmail, location_area: locationArea, location_city: locationCity },
        propertyId
      );
      return res.status(201).json({
        ok: true,
        autoPublished: true,
        propertyId,
        message: "Your listing is live and verified on Market Mizan."
      });
    }

    return res.status(201).json({
      ok: true,
      submissionId,
      message: "Your listing was submitted for review.",
      confirmationEmail: { sent: Boolean(confirmation?.ok), to: confirmation?.to || null }
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getProperties,
  getPropertiesBatch,
  getPropertyById,
  getFeatured,
  submitListing,
  getPriceHistory,
  buildWhere,
  resolvePriceColumn
};

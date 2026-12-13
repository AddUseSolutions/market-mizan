const { query, dialect } = require("../db/connection");
const { clampString } = require("../utils/sanitize");
const { computeHmloScore, fetchNeighborhoodStats, groupNeighborhoodStats } = require("../utils/hmlo");
const { assignJustPropertyListingsToEpm } = require("../utils/assignJustPropertyToEpm");
const { repairJustPropertyImages } = require("../utils/repairJustPropertyImages");
const { repairRealEthioImages } = require("../utils/repairRealEthioImages");
const { repairExpatImages } = require("../utils/repairExpatImages");
const { repairListingStatuses } = require("../utils/repairListingStatuses");
const { repairListingPrices } = require("../utils/repairListingPrices");
const { dedupeJustPropertyListings } = require("../utils/dedupeJustPropertyListings");
const { implausiblePriceWhereSql } = require("../utils/listingFilters");
const { selectPublicGallery } = require("../utils/publicGallery");
const { publishVerifiedListing, updateVerifiedListing, sendListingApprovedEmail, sendListingRejectedEmail } = require("../utils/publishListing");
const { normalizeListingDraft, updateSubmissionDraft, findOwnerIdByEmail } = require("../utils/submissionEdit");
const { resolveRejectionReason } = require("../utils/rejectionReasons");
const { resolveBrokerSubmitter } = require("../utils/brokerSubmitter");
const { invalidateDashboardStats } = require("./dashboardController");

const SUBMISSION_LIST_COLUMNS = `
  id, title, listing_mode, property_type, property_category,
  price, price_etb, price_usd, size_m2, land_area_m2,
  rooms, bedrooms, bathrooms, kitchens, living_rooms, maid_bedrooms, maid_bathrooms,
  location_area, location_city, available_from,
  contact_name, contact_email, contact_phone,
  latitude, longitude, notes,
  description_original, description_summary, ai_description, ai_title_suggestion,
  status, created_at, reviewed_at, rejection_reason, published_property_id
`;

function submissionImageCountSql() {
  if (dialect === "postgres") {
    return `CASE WHEN images IS NULL THEN 0 ELSE COALESCE(jsonb_array_length(images::jsonb), 0) END`;
  }
  return `CASE WHEN images IS NULL THEN 0 ELSE COALESCE(JSON_LENGTH(images), 0) END`;
}

async function getSubmissions(req, res, next) {
  try {
    const status = req.query.status || "pending";
    const [rows] = await query(
      `SELECT ${SUBMISSION_LIST_COLUMNS}, ${submissionImageCountSql()} AS image_count
       FROM listing_submissions WHERE status = ? ORDER BY created_at DESC LIMIT 100`,
      [status]
    );
    res.json(rows);
  } catch (e) {
    next(e);
  }
}

async function getSubmissionById(req, res, next) {
  try {
    const id = Number(req.params.id);
    const [rows] = await query(`SELECT * FROM listing_submissions WHERE id = ? LIMIT 1`, [id]);
    if (!rows.length) return res.status(404).json({ message: "Submission not found." });
    res.json(rows[0]);
  } catch (e) {
    next(e);
  }
}

async function updateSubmission(req, res, next) {
  try {
    const id = Number(req.params.id);
    const [rows] = await query(`SELECT * FROM listing_submissions WHERE id = ? LIMIT 1`, [id]);
    if (!rows.length) return res.status(404).json({ message: "Submission not found." });
    if (rows[0].status !== "pending") {
      return res.status(400).json({ message: "Only pending submissions can be edited." });
    }
    const draft = normalizeListingDraft(req.body || {}, { existing: rows[0] });
    if (!draft.ok) return res.status(400).json({ message: draft.message });
    await updateSubmissionDraft(id, draft.fields);
    const [updated] = await query(`SELECT * FROM listing_submissions WHERE id = ? LIMIT 1`, [id]);
    res.json(updated[0]);
  } catch (e) {
    next(e);
  }
}

async function publishSubmission(req, res, next) {
  try {
    const id = Number(req.params.id);
    const body = req.body || {};
    const isPaid = Boolean(body.isPaid);
    const publisherType = clampString(body.publisherType || "landlord", 20) || "landlord";

    const [rows] = await query(`SELECT * FROM listing_submissions WHERE id = ? LIMIT 1`, [id]);
    if (!rows.length) return res.status(404).json({ message: "Submission not found." });
    const sub = rows[0];
    if (sub.status === "published") {
      return res.status(400).json({ message: "Already published.", propertyId: sub.published_property_id });
    }

    const gallery = selectPublicGallery(sub.images, body.imageIndexes);
    if (!gallery.ok) return res.status(400).json({ message: gallery.message });

    // A broker's own submission (e.g. EPM staff on the public form) stays under the broker's
    // name, so it is synced to their site like their other listings.
    const broker = await resolveBrokerSubmitter(sub.contact_email);
    const ownerId = broker ? broker.ownerId : await findOwnerIdByEmail(sub.contact_email);
    const isRevision = Boolean(sub.published_property_id);
    let propertyId;
    try {
      if (isRevision) {
        propertyId = await updateVerifiedListing(sub.published_property_id, sub, {
          publisherType: broker ? broker.publisherType : publisherType,
          isPaid: broker ? broker.isPaid : isPaid,
          ownerId,
          images: gallery.images
        });
      } else {
        propertyId = await publishVerifiedListing(sub, {
          ownerId,
          publisherType: broker ? broker.publisherType : publisherType,
          isPaid: broker ? broker.isPaid : isPaid,
          sourceName: broker ? broker.sourceName : "Market Mizan",
          images: gallery.images
        });
      }
    } catch (publishErr) {
      if (publishErr.status === 400) return res.status(400).json({ message: publishErr.message });
      throw publishErr;
    }

    await query(
      `UPDATE listing_submissions SET status = 'published', reviewed_at = NOW(), reviewed_by = ?,
       published_property_id = ?, rejection_reason = NULL WHERE id = ?`,
      [req.user.id, propertyId, id]
    );
    invalidateDashboardStats();

    const mail = await sendListingApprovedEmail(sub, propertyId);
    res.json({
      ok: true,
      propertyId,
      listingRef: mail.listingRef || null,
      approvalEmail: { sent: Boolean(mail.ok), to: mail.to || null, reason: mail.ok ? null : mail.reason }
    });
  } catch (e) {
    next(e);
  }
}

async function rejectSubmission(req, res, next) {
  try {
    const id = Number(req.params.id);
    const reason = resolveRejectionReason(req.body || {});
    if (!reason.ok) return res.status(400).json({ message: reason.message });

    const [rows] = await query(`SELECT * FROM listing_submissions WHERE id = ? LIMIT 1`, [id]);
    if (!rows.length) return res.status(404).json({ message: "Submission not found." });
    const sub = rows[0];
    if (sub.status === "published") {
      return res.status(400).json({ message: "This submission is already published. Deactivate the property instead." });
    }
    if (sub.status === "rejected") {
      return res.status(400).json({ message: "This submission was already rejected." });
    }

    await query(
      `UPDATE listing_submissions SET status = 'rejected', reviewed_at = NOW(), reviewed_by = ?, rejection_reason = ? WHERE id = ?`,
      [req.user.id, reason.stored, id]
    );
    invalidateDashboardStats();

    const mail = req.body?.notify === false ? null : await sendListingRejectedEmail(sub, reason);
    res.json({
      ok: true,
      reason: reason.stored,
      rejectionEmail: mail
        ? { sent: Boolean(mail.ok), to: mail.to || null, reason: mail.ok ? null : mail.reason }
        : { sent: false, to: null, reason: "Not requested" }
    });
  } catch (e) {
    next(e);
  }
}

async function verifyProperty(req, res, next) {
  try {
    const { property_id } = req.params;
    const body = req.body || {};
    const isPaid = body.isPaid != null ? Boolean(body.isPaid) : undefined;
    const publisherType = body.publisherType ? clampString(body.publisherType, 20) : undefined;

    const sets = ["verification_status = 'verified'", "listing_origin = 'verified'", "verified_at = NOW()", "last_verified_check = NOW()"];
    const params = [];
    if (isPaid !== undefined) {
      sets.push("is_paid = ?");
      params.push(isPaid);
    }
    if (publisherType) {
      sets.push("publisher_type = ?");
      params.push(publisherType);
    }
    params.push(property_id);

    await query(`UPDATE properties SET ${sets.join(", ")} WHERE property_id = ?`, params);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

async function deactivateProperty(req, res, next) {
  try {
    const raw = String(req.params.property_id || "").trim();
    const { parseListingRef } = require("../utils/listingRef");
    const refId = parseListingRef(raw);
    let result;
    if (refId) {
      [result] = await query(
        `UPDATE properties SET is_active = FALSE, last_seen = NOW()
         WHERE id = ? OR property_id = ?`,
        [refId, raw]
      );
    } else {
      [result] = await query(
        `UPDATE properties SET is_active = FALSE, last_seen = NOW()
         WHERE property_id = ?`,
        [raw]
      );
    }
    const updated = Number(result?.rowCount ?? result?.affectedRows ?? 0);
    if (!updated) return res.status(404).json({ message: "Listing not found." });
    res.json({ ok: true, deactivated: updated });
  } catch (e) {
    next(e);
  }
}

async function getNeighborhoodStats(req, res, next) {
  try {
    const rows = await fetchNeighborhoodStats(query, dialect);
    res.json(groupNeighborhoodStats(rows));
  } catch (e) {
    next(e);
  }
}

async function runMaintenance(req, res, next) {
  try {
    const maxDays = Number(process.env.CRAWLED_MAX_AGE_DAYS || 365);
    if (dialect === "postgres") {
      await query(
        `UPDATE properties SET is_active = FALSE
         WHERE is_active = TRUE AND listing_origin = 'crawled'
           AND first_seen < NOW() - ($1 || ' days')::interval`,
        [maxDays]
      );
    } else {
      await query(
        `UPDATE properties SET is_active = FALSE
         WHERE is_active = TRUE AND listing_origin = 'crawled'
           AND first_seen < DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [maxDays]
      );
    }

    const { enforceTakedowns } = require("../utils/takedownListings");
    const takedown = await enforceTakedowns(query);
    let jpConsistency = { updated: 0 };
    try {
      const { repairJustPropertyConsistency } = require("../utils/repairJustPropertyConsistency");
      jpConsistency = await repairJustPropertyConsistency({ limit: 800 });
    } catch (e) {
      console.error("JP consistency repair in maintenance failed:", e.message);
    }

    // Hide typos / impossible prices (e.g. ETB 2,500/mo rent) from the public site.
    const [priceResult] = await query(
      `UPDATE properties
       SET is_active = FALSE, last_seen = NOW()
       WHERE is_active = TRUE
         AND ${implausiblePriceWhereSql()}`
    );
    const implausibleDeactivated = priceResult?.rowCount ?? priceResult?.affectedRows ?? 0;

    res.json({
      ok: true,
      deactivatedOlderThanDays: maxDays,
      takedownDeactivated: Number(takedown?.deactivated) || 0,
      absurdSpecsDeactivated: Number(takedown?.absurdDeactivated) || 0,
      implausiblePriceDeactivated: Number(implausibleDeactivated) || 0,
      justPropertyConsistencyUpdated: Number(jpConsistency?.updated) || 0,
      justPropertyNearDuplicateGroups: Number(jpConsistency?.nearDuplicateGroups) || 0
    });
  } catch (e) {
    next(e);
  }
}

async function countCrawledListings() {
  const [rows] = await query(
    `SELECT COUNT(*) AS n FROM properties WHERE listing_origin = 'crawled'`
  );
  return Number(rows[0]?.n ?? 0);
}

async function resetCrawledForRescrape(req, res, next) {
  try {
    const mode = String(req.body?.mode || "soft").toLowerCase();
    const crawledTotal = await countCrawledListings();

    if (mode === "hard") {
      const idsSubquery = `SELECT property_id FROM properties WHERE listing_origin = 'crawled'`;
      await query(`DELETE FROM price_history WHERE property_id IN (${idsSubquery})`);
      await query(`DELETE FROM property_reviews WHERE property_id IN (${idsSubquery})`);
      await query(`DELETE FROM listing_confirmations WHERE property_id IN (${idsSubquery})`);
      await query(`DELETE FROM user_favorites WHERE property_id IN (${idsSubquery})`);
      await query(`DELETE FROM listing_crowd_flags WHERE property_id IN (${idsSubquery})`);
      const [result] = await query(`DELETE FROM properties WHERE listing_origin = 'crawled'`);
      const deleted = result?.rowCount ?? result?.affectedRows ?? crawledTotal;
      return res.json({
        ok: true,
        mode: "hard",
        crawledTotal,
        deleted,
        hint: "Run scraper with forceRescrape=true next."
      });
    }

    const [result] = await query(
      `UPDATE properties
       SET scraped_at = NULL,
           last_scrape_error_at = NULL,
           last_scrape_error_type = NULL
       WHERE listing_origin = 'crawled'`
    );
    const updated = result?.rowCount ?? result?.affectedRows ?? crawledTotal;
    res.json({
      ok: true,
      mode: "soft",
      crawledTotal,
      updated,
      hint: "Run scraper with forceRescrape=true (SCRAPER_SKIP_IF_SCRAPED_WITHIN_HOURS=0 for one run)."
    });
  } catch (e) {
    next(e);
  }
}

async function assignJustPropertyToEpm(req, res, next) {
  try {
    const agencyName = String(req.body?.agencyName || "").trim() || undefined;
    const shortName = String(req.body?.shortName || "").trim().slice(0, 10) || undefined;
    const result = await assignJustPropertyListingsToEpm({ agencyName, shortName });
    res.json(result);
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ message: error.message });
    next(error);
  }
}

async function repairJustPropertyImagesHandler(req, res, next) {
  try {
    const limitRaw = Number(req.body?.limit ?? req.query?.limit ?? 25);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 100) : 25;
    const sleepMsRaw = Number(req.body?.sleepMs ?? 600);
    const sleepMs = Number.isFinite(sleepMsRaw) && sleepMsRaw >= 0 ? Math.min(sleepMsRaw, 5000) : 600;
    const force = Boolean(req.body?.force ?? req.query?.force);
    const minUniqueRaw = Number(req.body?.minUnique ?? 3);
    const minUnique = Number.isFinite(minUniqueRaw) && minUniqueRaw > 0 ? Math.min(minUniqueRaw, 12) : 3;
    const result = await repairJustPropertyImages({ limit, sleepMs, force, minUnique });
    res.json({ ok: true, ...result });
  } catch (error) {
    next(error);
  }
}

async function repairRealEthioImagesHandler(req, res, next) {
  try {
    const limitRaw = Number(req.body?.limit ?? req.query?.limit ?? 25);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 100) : 25;
    const sleepMsRaw = Number(req.body?.sleepMs ?? 700);
    const sleepMs = Number.isFinite(sleepMsRaw) && sleepMsRaw >= 0 ? Math.min(sleepMsRaw, 5000) : 700;
    const force = Boolean(req.body?.force ?? req.query?.force);
    const propertyIds = Array.isArray(req.body?.propertyIds)
      ? req.body.propertyIds
      : req.body?.propertyId
        ? [req.body.propertyId]
        : [];
    const imagesById =
      req.body?.imagesById && typeof req.body.imagesById === "object" ? req.body.imagesById : null;
    const result = await repairRealEthioImages({ limit, sleepMs, force, propertyIds, imagesById });
    res.json({ ok: true, ...result });
  } catch (error) {
    next(error);
  }
}

async function repairExpatImagesHandler(req, res, next) {
  try {
    const limitRaw = Number(req.body?.limit ?? req.query?.limit ?? 40);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 120) : 40;
    const sleepMsRaw = Number(req.body?.sleepMs ?? 800);
    const sleepMs = Number.isFinite(sleepMsRaw) && sleepMsRaw >= 0 ? Math.min(sleepMsRaw, 5000) : 800;
    const force = Boolean(req.body?.force ?? req.query?.force);
    const propertyIds = Array.isArray(req.body?.propertyIds)
      ? req.body.propertyIds
      : req.body?.propertyId
        ? [req.body.propertyId]
        : [];
    const result = await repairExpatImages({ limit, sleepMs, force, propertyIds });
    res.json({ ok: true, ...result });
  } catch (error) {
    next(error);
  }
}

async function getListingInventory(req, res, next) {
  try {
    const { priceCapClause, rentalStatusSql, usdEstimateSql } = require("../utils/listingFilters");
    const etb = `COALESCE(price_etb, price)`;
    const usd = usdEstimateSql();
    const hasImagesSql =
      dialect === "postgres"
        ? `(images IS NOT NULL AND images::text NOT IN ('[]', 'null', '') AND LENGTH(TRIM(images::text)) > 2)`
        : `(images IS NOT NULL AND JSON_LENGTH(images) > 0)`;
    const hasTitleSql = `(title IS NOT NULL AND TRIM(title) <> '' AND title NOT LIKE 'Listing %')`;
    const cityOkSql = `(LOWER(TRIM(COALESCE(NULLIF(TRIM(location_city), ''), 'Addis Ababa'))) = 'addis ababa')`;
    const verifiedSql = `LOWER(COALESCE(verification_status, 'unverified')) = 'verified'`;
    const searchableSql = `(${hasImagesSql} OR ${verifiedSql})`;
    const publicSql = `(is_active = TRUE AND ${cityOkSql} AND ${hasTitleSql} AND ${searchableSql} AND ${priceCapClause()})`;

    const [bySource] = await query(
      `SELECT
         COALESCE(source_website, '(none)') AS source_website,
         COUNT(*)::int AS total,
         SUM(CASE WHEN is_active THEN 1 ELSE 0 END)::int AS active,
         SUM(CASE WHEN is_active AND ${hasTitleSql} THEN 1 ELSE 0 END)::int AS active_titled,
         SUM(CASE WHEN is_active AND ${hasImagesSql} THEN 1 ELSE 0 END)::int AS active_with_images,
         SUM(CASE WHEN is_active AND ${verifiedSql} THEN 1 ELSE 0 END)::int AS active_verified,
         SUM(CASE WHEN is_active AND ${searchableSql} THEN 1 ELSE 0 END)::int AS active_searchable_media,
         SUM(CASE WHEN is_active AND ${cityOkSql} THEN 1 ELSE 0 END)::int AS active_addis,
         SUM(CASE WHEN ${publicSql} THEN 1 ELSE 0 END)::int AS public_visible,
         SUM(CASE WHEN is_active AND ${rentalStatusSql()} AND ${etb} IS NOT NULL AND ${etb} > 0 AND ${etb} < 8000 THEN 1 ELSE 0 END)::int AS active_rent_etb_below_floor,
         SUM(CASE WHEN is_active AND ${rentalStatusSql()} AND ${usd} IS NOT NULL AND ${usd} > 0 AND ${usd} < 80 THEN 1 ELSE 0 END)::int AS active_rent_usd_below_floor,
         SUM(CASE WHEN is_active AND ${rentalStatusSql()} AND ${etb} IS NOT NULL AND ${etb} >= 8000 AND ${usd} IS NOT NULL AND ${usd} > 0 AND ${usd} < 80 THEN 1 ELSE 0 END)::int AS active_rent_etb_ok_but_usd_low,
         SUM(CASE WHEN is_active AND NOT ${rentalStatusSql()} AND ${etb} IS NOT NULL AND ${etb} > 30000000 THEN 1 ELSE 0 END)::int AS active_sale_etb_above_old_30m_cap,
         SUM(CASE WHEN is_active AND NOT ${hasImagesSql} AND NOT ${verifiedSql} THEN 1 ELSE 0 END)::int AS active_no_images_unverified
       FROM properties
       GROUP BY source_website
       ORDER BY active DESC`
    );

    const [[totals]] = await query(
      `SELECT
         COUNT(*)::int AS total,
         SUM(CASE WHEN is_active THEN 1 ELSE 0 END)::int AS active,
         SUM(CASE WHEN ${publicSql} THEN 1 ELSE 0 END)::int AS public_visible
       FROM properties`
    );

    const propertyId = String(req.query.property_id || req.query.propertyId || "").trim();
    let lookup = null;
    if (propertyId) {
      const [rows] = await query(
        `SELECT property_id, source_website, is_active, title, property_status,
                price, price_etb, price_usd, verification_status,
                CASE WHEN ${hasImagesSql} THEN TRUE ELSE FALSE END AS has_images,
                location_city, detail_url, last_seen, first_seen
         FROM properties
         WHERE property_id = ?
         LIMIT 1`,
        [propertyId]
      );
      lookup = rows?.[0] || null;
    }

    res.json({
      ok: true,
      totals,
      bySource,
      lookup,
      notes: {
        public_visible: "Same gates as GET /api/properties (active + Addis + title + images|verified + priceCap)",
        active_rent_etb_ok_but_usd_low: "Likely hidden by old priceCap that OR'd usd<80 even when ETB was fine"
      }
    });
  } catch (error) {
    next(error);
  }
}

async function repairListingStatusesHandler(req, res, next) {
  try {
    const dryRun = Boolean(req.body?.dryRun ?? req.query?.dryRun);
    const limitRaw = Number(req.body?.limit ?? req.query?.limit ?? 5000);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 20000) : 5000;
    const result = await repairListingStatuses({ dryRun, limit });
    res.json({ ok: true, ...result });
  } catch (error) {
    next(error);
  }
}

async function repairListingPricesHandler(req, res, next) {
  try {
    const limitRaw = Number(req.body?.limit ?? req.query?.limit ?? 40);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 150) : 40;
    const sleepMsRaw = Number(req.body?.sleepMs ?? 700);
    const sleepMs = Number.isFinite(sleepMsRaw) && sleepMsRaw >= 0 ? Math.min(sleepMsRaw, 5000) : 700;
    const propertyIds = Array.isArray(req.body?.propertyIds)
      ? req.body.propertyIds
      : req.body?.propertyId
        ? [req.body.propertyId]
        : [];
    const pricesById =
      req.body?.pricesById && typeof req.body.pricesById === "object" ? req.body.pricesById : null;
    const result = await repairListingPrices({ limit, sleepMs, propertyIds, pricesById });
    res.json({ ok: true, ...result });
  } catch (error) {
    next(error);
  }
}

async function dedupeJustPropertyHandler(req, res, next) {
  try {
    const dryRun = Boolean(req.body?.dryRun ?? req.query?.dryRun);
    const result = await dedupeJustPropertyListings({ dryRun });
    if (!dryRun && result.deactivated > 0) {
      // Re-stamp EPM ownership on survivors after merge.
      try {
        await assignJustPropertyListingsToEpm({});
        result.reassignedToEpm = true;
      } catch (e) {
        result.reassignedToEpm = false;
        result.reassignError = e.message || String(e);
      }
    }
    res.json({ ok: true, ...result });
  } catch (error) {
    next(error);
  }
}

/** Admin: pull Hoblen developer projects into the New Building preview. */
async function importHoblenHandler(req, res, next) {
  try {
    const { importHoblenListings } = require("../utils/importHoblen");
    const limit = Number(req.body?.limit || req.query?.limit || 80);
    const result = await importHoblenListings({ limit });
    res.json({ ok: true, ...result });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getSubmissions,
  getSubmissionById,
  updateSubmission,
  publishSubmission,
  rejectSubmission,
  verifyProperty,
  deactivateProperty,
  getNeighborhoodStats,
  runMaintenance,
  resetCrawledForRescrape,
  assignJustPropertyToEpm,
  repairJustPropertyImagesHandler,
  repairRealEthioImagesHandler,
  repairExpatImagesHandler,
  repairListingStatusesHandler,
  repairListingPricesHandler,
  getListingInventory,
  dedupeJustPropertyHandler,
  importHoblenHandler
};

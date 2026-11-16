const { query, dialect } = require("../db/connection");
const {
  normalizeListingFacts,
  nearDuplicateKey,
  parseFeatures
} = require("./listingFacts");

async function updateRow(propertyId, { property_size_m2, land_area_m2, furnished, features }) {
  const featuresJson = JSON.stringify(features);
  if (dialect === "postgres") {
    await query(
      `UPDATE properties
       SET property_size_m2 = ?,
           land_area_m2 = ?,
           furnished = ?,
           features = CAST(? AS jsonb),
           last_seen = NOW()
       WHERE property_id = ?`,
      [property_size_m2, land_area_m2, furnished, featuresJson, propertyId]
    );
  } else {
    await query(
      `UPDATE properties
       SET property_size_m2 = ?,
           land_area_m2 = ?,
           furnished = ?,
           features = ?,
           last_seen = NOW()
       WHERE property_id = ?`,
      [property_size_m2, land_area_m2, furnished ? 1 : 0, featuresJson, propertyId]
    );
  }
}

/**
 * Fix Just Property rows with copied plot→living sizes and furnished conflicts.
 * Also reports soft near-duplicates (same cover image + same rent) without merging.
 */
async function repairJustPropertyConsistency({ limit = 500 } = {}) {
  const lim = Number.isFinite(limit) && limit > 0 ? Math.min(limit, 2000) : 500;
  const [rows] = await query(
    `SELECT property_id, title, property_type, property_size_m2, land_area_m2,
            furnished, features, description, description_original,
            images, price_usd, price_etb, price
     FROM properties
     WHERE is_active = TRUE
       AND source_website = 'just.property'
     ORDER BY last_seen DESC
     LIMIT ?`,
    [lim]
  );

  const results = {
    scanned: (rows || []).length,
    updated: 0,
    details: [],
    nearDuplicateGroups: 0,
    nearDuplicates: []
  };

  const nearGroups = new Map();

  for (const row of rows || []) {
    const normalized = normalizeListingFacts(row);
    const key = nearDuplicateKey(row);
    if (key) {
      if (!nearGroups.has(key)) nearGroups.set(key, []);
      nearGroups.get(key).push(row.property_id);
    }

    const livingChanged =
      (normalized.property_size_m2 == null && row.property_size_m2 != null) ||
      (normalized.property_size_m2 != null &&
        row.property_size_m2 != null &&
        Number(normalized.property_size_m2) !== Number(row.property_size_m2));
    const furnishedChanged = Boolean(row.furnished) !== Boolean(normalized.furnished);
    const featuresIn = parseFeatures(row.features);
    const featuresChanged = JSON.stringify(featuresIn) !== JSON.stringify(normalized.features);

    if (!livingChanged && !furnishedChanged && !featuresChanged) continue;

    await updateRow(row.property_id, {
      property_size_m2: normalized.property_size_m2,
      land_area_m2: normalized.land_area_m2 ?? row.land_area_m2,
      furnished: normalized.furnished,
      features: normalized.features
    });
    results.updated += 1;
    results.details.push({
      propertyId: row.property_id,
      living: normalized.property_size_m2,
      furnished: normalized.furnished,
      quality: normalized.quality,
      livingChanged,
      furnishedChanged,
      featuresChanged
    });
  }

  for (const [key, ids] of nearGroups.entries()) {
    const unique = [...new Set(ids)];
    if (unique.length < 2) continue;
    results.nearDuplicateGroups += 1;
    results.nearDuplicates.push({ key, propertyIds: unique });
  }

  return results;
}

module.exports = {
  repairJustPropertyConsistency,
  parseFeatures
};

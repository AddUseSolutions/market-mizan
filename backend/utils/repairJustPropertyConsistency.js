const { query, dialect } = require("../db/connection");
const { sanitizeHouseAreas, resolveFurnished, cleanFeatureList } = require("./listingFacts");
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
 */
async function repairJustPropertyConsistency({ limit = 500 } = {}) {
  const lim = Number.isFinite(limit) && limit > 0 ? Math.min(limit, 2000) : 500;
  const [rows] = await query(
    `SELECT property_id, title, property_type, property_size_m2, land_area_m2,
            furnished, features, description, description_original
     FROM properties
     WHERE is_active = TRUE
       AND source_website = 'just.property'
     ORDER BY last_seen DESC
     LIMIT ?`,
    [lim]
  );

  const results = { scanned: (rows || []).length, updated: 0, details: [] };

  for (const row of rows || []) {
    const areas = sanitizeHouseAreas(row);
    const featuresIn = parseFeatures(row.features);
    const furnished = resolveFurnished({
      furnished: row.furnished,
      features: featuresIn,
      title: row.title,
      description: row.description,
      description_original: row.description_original
    });
    const features = cleanFeatureList(featuresIn, { furnished });

    const livingChanged =
      (areas.property_size_m2 == null && row.property_size_m2 != null) ||
      (areas.property_size_m2 != null &&
        row.property_size_m2 != null &&
        Number(areas.property_size_m2) !== Number(row.property_size_m2));
    const furnishedChanged = Boolean(row.furnished) !== furnished;
    const featuresChanged = JSON.stringify(featuresIn) !== JSON.stringify(features);

    if (!livingChanged && !furnishedChanged && !featuresChanged) continue;

    await updateRow(row.property_id, {
      property_size_m2: areas.property_size_m2,
      land_area_m2: areas.land_area_m2 ?? row.land_area_m2,
      furnished,
      features
    });
    results.updated += 1;
    results.details.push({
      propertyId: row.property_id,
      living: areas.property_size_m2,
      furnished,
      clearedEqualAreas: livingChanged,
      furnishedChanged,
      featuresChanged
    });
  }

  return results;
}

module.exports = {
  repairJustPropertyConsistency,
  parseFeatures
};

/**
 * Listings Benjam asked to remove — stay inactive even if something reimports them.
 */
const TAKEDOWN_PROPERTY_IDS = [
  "verified-mvqyocbb-xof57i",
  "verified-mvqyofwr-3rg9q9",
  "verified-mvqyne94-j2qm79", // MM3628 — Benjam: delete
  "HL-0000014",
  "HL-0000011",
  "HL-0000002"
];

function isTakedownPropertyId(propertyId) {
  return TAKEDOWN_PROPERTY_IDS.includes(String(propertyId || "").trim());
}

/** SQL fragment: exclude hard takedowns from the public catalog. */
function takedownExcludeSql() {
  const ids = TAKEDOWN_PROPERTY_IDS.map((id) => `'${id.replace(/'/g, "''")}'`).join(", ");
  return `property_id NOT IN (${ids})`;
}

/**
 * Impossible residential stats from broken publish/test data
 * (e.g. 9,322,858 bedrooms). Hotel buildings with ~20–60 rooms stay visible.
 */
function absurdSpecsSql() {
  return `(
    (bedrooms IS NOT NULL AND bedrooms > 200)
    OR (bathrooms IS NOT NULL AND bathrooms > 100)
  )`;
}

async function enforceTakedowns(query) {
  if (typeof query !== "function") return { deactivated: 0 };
  const placeholders = TAKEDOWN_PROPERTY_IDS.map(() => "?").join(",");
  const [result] = await query(
    `UPDATE properties
     SET is_active = FALSE,
         verification_status = 'unverified',
         verified_at = NULL,
         last_seen = NOW()
     WHERE property_id IN (${placeholders})
       AND (
         is_active = TRUE
         OR LOWER(COALESCE(verification_status, '')) = 'verified'
       )`,
    TAKEDOWN_PROPERTY_IDS
  );
  const [absurd] = await query(
    `UPDATE properties
     SET is_active = FALSE, last_seen = NOW()
     WHERE is_active = TRUE
       AND ${absurdSpecsSql()}`
  );
  return {
    deactivated: Number(result?.affectedRows ?? result?.rowCount ?? 0),
    absurdDeactivated: Number(absurd?.affectedRows ?? absurd?.rowCount ?? 0)
  };
}

module.exports = {
  TAKEDOWN_PROPERTY_IDS,
  isTakedownPropertyId,
  takedownExcludeSql,
  absurdSpecsSql,
  enforceTakedowns
};

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Date the source last updated the listing: "Updated on April 8, 2026 …" text, else first seen by Mizan. */
export function sourceUpdatedDate(property) {
  const raw = String(property?.source_listing_updated || "");
  const m = raw.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (m) {
    const mi = MONTHS.indexOf(m[1].toLowerCase());
    if (mi >= 0) return new Date(Date.UTC(Number(m[3]), mi, Number(m[2])));
  }
  const iso = raw.match(/\d{4}-\d{2}-\d{2}/);
  if (iso) return new Date(`${iso[0]}T00:00:00Z`);
  const first = property?.first_seen ? new Date(property.first_seen) : null;
  return first && !Number.isNaN(first.getTime()) ? first : null;
}

/** Listings not updated by their source for 12 months or more (IT-11). Our own verified listings are never flagged. */
export function isStaleListing(property, now = Date.now()) {
  if (!property || property.listing_origin === "verified") return false;
  const d = sourceUpdatedDate(property);
  if (!d) return false;
  return now - d.getTime() >= 365 * 24 * 60 * 60 * 1000;
}

export function staleMonthLabel(property) {
  const d = sourceUpdatedDate(property);
  return d ? d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) : "";
}

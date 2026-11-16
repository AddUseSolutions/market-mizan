/**
 * Prefer clear copy about furnishings over a weak boolean / chip.
 * Matches backend listingFacts.resolveFurnished for JP edge cases.
 */
export function isFurnished(property) {
  const title = String(property?.title || "").toLowerCase();
  const desc = `${property?.description || ""} ${property?.description_original || ""}`.toLowerCase();

  const descSaysFurnished =
    /\bpremium furnishings?\b|\bquality furnishings?\b|\bfully furnished\b|\bfurnished apartment\b|\bwith furnishings\b/.test(
      desc
    ) || (/\bfurnishings\b/.test(desc) && !/\bunfurnished\b/.test(desc));
  if (descSaysFurnished) return true;

  const explicitUnfurn =
    /\bunfurnished\b|\bun-furnished\b|\bnot furnished\b/.test(title) ||
    /\bunfurnished\b|\bun-furnished\b|\bnot furnished\b/.test(desc);
  if (explicitUnfurn) return false;

  const raw = property?.furnished ?? property?.is_furnished ?? property?.furnishing;
  if (raw === true || raw === 1 || raw === "1") return true;
  if (raw === false || raw === 0 || raw === "0") return false;

  if (raw != null && raw !== "") {
    const text = String(raw).trim().toLowerCase();
    if (text === "true" || text === "yes" || text === "furnished") return true;
    if (text === "false" || text === "no" || text === "unfurnished" || text === "not furnished") {
      return false;
    }
  }

  return false;
}

export function formatFurnishedStatus(property, t) {
  return isFurnished(property) ? t("furnishedYes") : t("furnishedNo");
}

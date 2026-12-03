/** URL keys that mean the user has started a listing search (not just browsing the hero). */
const ACTIVE_SEARCH_KEYS = [
  "search",
  "listing_mode",
  "property_type",
  "property_type_group",
  "bedrooms",
  "area",
  "district",
  "min_price",
  "max_price",
  "min_size",
  "max_size",
  "bathrooms",
  "furnished",
  "source"
];

export function hasActiveListingSearch(params) {
  if (!params) return false;
  return ACTIVE_SEARCH_KEYS.some((key) => {
    const v = String(params.get?.(key) || "").trim();
    return Boolean(v);
  });
}

/** Scroll listings into view after Search / filters (Benjam UX). */
export function scrollListingsIntoView() {
  requestAnimationFrame(() => {
    const el = document.getElementById("listings");
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    if (top < 80) return;
    el.scrollIntoView({ behavior: "auto", block: "start" });
  });
}

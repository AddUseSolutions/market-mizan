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

/** Bring the listings block up under the header, once the compact layout has settled. */
export function scrollListingsIntoView() {
  const run = () => {
    const el = document.getElementById("listings");
    if (!el) return;
    const header = document.querySelector(".sticky")?.getBoundingClientRect().height || 0;
    const top = window.scrollY + el.getBoundingClientRect().top - header - 12;
    if (top > 8) window.scrollTo(0, top);
  };
  requestAnimationFrame(run);
  setTimeout(run, 80);
}

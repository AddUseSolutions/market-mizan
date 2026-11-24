import assert from "node:assert/strict";
import { hasActiveListingSearch } from "./listingSearchUi.js";

assert.equal(hasActiveListingSearch(new URLSearchParams("")), false);
assert.equal(hasActiveListingSearch(new URLSearchParams("sort=ranked")), false);
assert.equal(hasActiveListingSearch(new URLSearchParams("listing_mode=for_rent")), true);
assert.equal(hasActiveListingSearch(new URLSearchParams("search=bole")), true);
assert.equal(hasActiveListingSearch(new URLSearchParams("area=Bole&page=2")), true);

console.log("listingSearchUi.test.js ok");

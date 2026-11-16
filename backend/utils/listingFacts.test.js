const assert = require("assert");
const { sanitizeHouseAreas, resolveFurnished, cleanFeatureList } = require("./listingFacts");

const equal = sanitizeHouseAreas({
  propertyType: "House",
  title: "6 Bedroom House To Let",
  property_size_m2: 1300,
  land_area_m2: 1300
});
assert.equal(equal.property_size_m2, null);
assert.equal(equal.land_area_m2, 1300);

const ok = sanitizeHouseAreas({
  propertyType: "House",
  title: "House",
  property_size_m2: 320,
  land_area_m2: 1400
});
assert.equal(ok.property_size_m2, 320);
assert.equal(ok.land_area_m2, 1400);

assert.equal(
  resolveFurnished({
    furnished: false,
    title: "Cozy 3-Bedroom Unfurnished Apartment",
    description: "premium furnishings and excellent lighting",
    features: []
  }),
  true
);

assert.equal(
  resolveFurnished({
    furnished: false,
    title: "5 Bedroom House To Let",
    description: "A soulful early 1970s double house",
    features: ["Pet Friendly", "Security", "Furnished"]
  }),
  false
);

assert.deepEqual(cleanFeatureList(["Pet Friendly", "Furnished", "Security"], { furnished: false }), [
  "Pet Friendly",
  "Security"
]);

const { areaM2OfListing, ppsUsdOfListing } = require("./listingFilters");
assert.equal(
  areaM2OfListing({
    property_type: "House",
    title: "House To Let",
    property_status: "For Rent",
    property_size_m2: 1300,
    land_area_m2: 1300
  }),
  null
);
assert.equal(
  ppsUsdOfListing({
    property_type: "House",
    title: "House To Let",
    property_status: "For Rent",
    price_usd: 3931,
    property_size_m2: 1300,
    land_area_m2: 1300
  }),
  null
);

console.log("listingFacts.test.js OK");

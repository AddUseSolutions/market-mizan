const assert = require("assert");
const {
  sanitizeHouseAreas,
  resolveFurnished,
  cleanFeatureList,
  normalizeListingFacts,
  nearDuplicateKey,
  coverImageKey
} = require("./listingFacts");

/** Fixtures from WhatsApp / ops reports — must not regress. */

// JP3087205: living = land 1300 → no rent PPS (~$3/m² was wrong)
const jp3087205 = {
  property_id: "JP3087205",
  property_type: "House",
  title: "6 Bedroom House To Let in Old Airport",
  property_status: "For Rent",
  property_size_m2: 1300,
  land_area_m2: 1300,
  price_usd: 3931,
  furnished: false,
  features: [],
  description: "Large family house on a generous plot."
};

const areas3087205 = sanitizeHouseAreas(jp3087205);
assert.equal(areas3087205.property_size_m2, null);
assert.equal(areas3087205.land_area_m2, 1300);
assert.equal(areas3087205.clearedEqualAreas, true);

const norm3087205 = normalizeListingFacts(jp3087205);
assert.equal(norm3087205.property_size_m2, null);
assert.equal(norm3087205.quality.pps_eligible, false);
assert.ok(norm3087205.quality.reasons.includes("living_cleared_equals_land"));

const { areaM2OfListing, ppsUsdOfListing } = require("./listingFilters");
assert.equal(areaM2OfListing(jp3087205), 1300);
assert.equal(ppsUsdOfListing(jp3087205), null);

// Plot-only house rent stays in the index when USD/m² is a real rent (JP3174318).
const plotOnly = {
  property_type: "House",
  title: "4 Bedroom House To Let",
  property_status: "For Rent",
  property_size_m2: null,
  land_area_m2: 560,
  price_usd: 10010.68
};
assert.equal(areaM2OfListing(plotOnly), 560);
assert.ok(Math.abs(ppsUsdOfListing(plotOnly) - 17.88) < 0.02);

// Distinct living/land stays
const okHouse = sanitizeHouseAreas({
  propertyType: "House",
  title: "House",
  property_size_m2: 320,
  land_area_m2: 1400
});
assert.equal(okHouse.property_size_m2, 320);
assert.equal(okHouse.land_area_m2, 1400);

// JP3171895: title Unfurnished but description “premium furnishings”
const jp3171895 = {
  property_id: "JP3171895",
  property_type: "Apartment",
  title: "Cozy 3-Bedroom Unfurnished Apartment",
  property_status: "For Rent",
  property_size_m2: 120,
  land_area_m2: null,
  price_usd: 1500,
  furnished: false,
  features: [],
  description: "Bright flat with premium furnishings and excellent lighting",
  images: ["https://cdn.example/abcdef0123456789abcdef0123456789.jpg"]
};

const furn3171895 = resolveFurnished(jp3171895);
assert.equal(furn3171895.value, true);
assert.equal(furn3171895.source, "description");
assert.equal(normalizeListingFacts(jp3171895).furnished, true);

// JP3077843: details unfurnished, lone Furnished chip (Exterior section)
const jp3077843 = {
  property_id: "JP3077843",
  property_type: "House",
  title: "5 Bedroom House To Let",
  property_status: "For Rent",
  property_size_m2: 280,
  land_area_m2: 500,
  furnished: false,
  features: ["Pet Friendly", "Security", "Furnished"],
  description: "A soulful early 1970s double house"
};

const furn3077843 = resolveFurnished(jp3077843);
assert.equal(furn3077843.value, false);
assert.deepEqual(cleanFeatureList(jp3077843.features, { furnished: false }), [
  "Pet Friendly",
  "Security"
]);
const norm3077843 = normalizeListingFacts(jp3077843);
assert.equal(norm3077843.furnished, false);
assert.deepEqual(norm3077843.features, ["Pet Friendly", "Security"]);
assert.ok(norm3077843.quality.reasons.includes("features_cleaned"));

// JP3171895 / JP3171928: same cover + same rent → soft near-dup signal (no auto-merge)
const jp3171928 = {
  ...jp3171895,
  property_id: "JP3171928",
  title: "Spacious 3-Bedroom Apartment",
  images: ["https://cdn.example/abcdef0123456789abcdef0123456789.jpg?w=800"]
};
assert.equal(coverImageKey(jp3171895.images), "abcdef0123456789abcdef0123456789");
assert.equal(nearDuplicateKey(jp3171895), nearDuplicateKey(jp3171928));
assert.notEqual(nearDuplicateKey(jp3171895), null);

console.log("listingFacts.test.js OK");

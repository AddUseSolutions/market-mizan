const test = require("node:test");
const assert = require("node:assert/strict");
const { matchListing, listingTypeKey, listingMode } = require("./alertMatcher");

const profile = {
  mode: "rent",
  property_types: ["apartment"],
  areas: ["Bole", "Nifas Silk-Lafto"],
  bedrooms_min: 2,
  bedrooms_max: 3,
  budget_min: 20000,
  budget_max: 80000,
  currency: "ETB",
  furnishing: "any"
};
const listing = {
  is_active: true,
  property_status: "For Rent",
  property_type: "Apartment",
  title: "2 Bedroom Apartment in Bole",
  canonical_area: "Bole",
  bedrooms: 2,
  price_etb: 50000,
  price_usd: 330
};

test("matching listing", () => {
  assert.deepEqual(matchListing(profile, listing), { ok: true });
});

test("rejects on each criterion", () => {
  assert.equal(matchListing(profile, { ...listing, property_status: "For Sale" }).reason, "mode");
  assert.equal(matchListing(profile, { ...listing, property_type: "Villa", title: "Villa in Bole" }).reason, "type");
  assert.equal(matchListing(profile, { ...listing, canonical_area: "Yeka" }).reason, "area");
  assert.equal(matchListing(profile, { ...listing, bedrooms: 4 }).reason, "bedrooms");
  assert.equal(matchListing(profile, { ...listing, bedrooms: null }).reason, "bedrooms_unknown");
  assert.equal(matchListing(profile, { ...listing, price_etb: 90000 }).reason, "budget");
  assert.equal(matchListing(profile, { ...listing, is_active: false }).reason, "inactive");
});

test("area spelling is normalised", () => {
  assert.equal(matchListing(profile, { ...listing, canonical_area: "Nifas Silk Lafto" }).ok, true);
});

test("usd budget uses usd price", () => {
  const p = { ...profile, currency: "USD", budget_min: 300, budget_max: 400 };
  assert.equal(matchListing(p, listing).ok, true);
  assert.equal(matchListing(p, { ...listing, price_usd: 500 }).reason, "budget");
});

test("empty filters match anything of the right mode", () => {
  const p = { mode: "rent", property_types: [], areas: [], currency: "ETB" };
  assert.equal(matchListing(p, { ...listing, bedrooms: null, price_etb: null, price_usd: null }).ok, true);
});

test("furnishing only excludes clear opposites", () => {
  const p = { ...profile, furnishing: "furnished" };
  assert.equal(matchListing(p, { ...listing, furnished: null }).ok, true);
  assert.equal(matchListing(p, { ...listing, furnished: false }).reason, "furnishing");
});

test("type and mode detection", () => {
  assert.equal(listingTypeKey({ property_type: "apartment units" }), "apartment");
  assert.equal(listingTypeKey({ property_type: "G+2 House" }), "house_villa");
  assert.equal(listingTypeKey({ property_type: "Condominium" }), "condominium");
  assert.equal(listingTypeKey({ property_type: "Office space" }), "commercial");
  assert.equal(listingMode({ property_status: "To Let" }), "rent");
});

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeAdminEdit } = require("./adminPropertyEdit");

const existing = { property_status: "For Rent", price_etb: 50000, price_usd: 350, property_size_m2: 120 };

test("only changed fields are returned", () => {
  const r = normalizeAdminEdit({ title: "  New title " }, existing, { etbPerUsd: 150 });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.fields), ["title"]);
  assert.equal(r.fields.title, "New title");
});

test("price change recomputes usd and pps", () => {
  const r = normalizeAdminEdit({ priceEtb: "60000" }, existing, { etbPerUsd: 150 });
  assert.equal(r.ok, true);
  assert.equal(r.priceChanged, true);
  assert.equal(r.fields.price_etb, 60000);
  assert.equal(r.fields.price_usd, 400);
  assert.ok("price_per_sqm_usd" in r.fields);
});

test("same price is not a change", () => {
  const r = normalizeAdminEdit({ priceEtb: 50000 }, existing, { etbPerUsd: 150 });
  assert.equal(r.priceChanged, false);
  assert.equal("price_etb" in r.fields, false);
});

test("rejects bad values", () => {
  assert.equal(normalizeAdminEdit({ title: "" }, existing).ok, false);
  assert.equal(normalizeAdminEdit({ bedrooms: 2.5 }, existing).ok, false);
  assert.equal(normalizeAdminEdit({ sizeM2: 9000 }, existing).ok, false);
  assert.equal(normalizeAdminEdit({ priceEtb: 100 }, existing).ok, false);
  assert.equal(normalizeAdminEdit({ locationArea: "Atlantis" }, existing).ok, false);
});

test("switching to sale with a rent-sized price is rejected or accepted by price rules", () => {
  const r = normalizeAdminEdit({ listingMode: "for_sale", priceEtb: 12000000 }, existing, { etbPerUsd: 150 });
  assert.equal(r.ok, true);
  assert.equal(r.fields.property_status, "For Sale");
});

test("features normalise from text", () => {
  const r = normalizeAdminEdit({ features: "Gym\nParking, Gym\n" }, existing);
  assert.equal(r.fields.features, JSON.stringify(["Gym", "Parking"]));
});

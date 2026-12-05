/**
 * Pricing trust helpers — run: npm test
 */
import assert from "node:assert/strict";
import {
  hasPlausiblePrice,
  getPriceLines,
  isRentalListing,
  livingAreaM2,
  areaM2ForPricing,
  pricePerSqm,
  formatPricePerSqm,
  formatLivingArea
} from "./pricing.js";
import { isFurnished } from "./furnished.js";

assert.equal(isRentalListing({ property_status: "For Rent" }), true);
assert.equal(isRentalListing({ listing_mode: "for_rent" }), true);
assert.equal(isRentalListing({ property_status: "For Sale" }), false);

assert.equal(hasPlausiblePrice({ property_status: "For Rent", price_etb: 2500 }), false);
assert.equal(hasPlausiblePrice({ property_status: "For Rent", price_etb: 25000 }), true);
assert.equal(hasPlausiblePrice({ property_status: "For Sale", price_etb: 100000 }), false);
assert.equal(hasPlausiblePrice({ property_status: "For Sale", price_etb: 5_000_000 }), true);
assert.equal(hasPlausiblePrice({ property_status: "For Sale", price_etb: 0 }), false);

const onRequest = getPriceLines({ property_status: "For Sale", price_etb: 0 });
assert.equal(onRequest.onRequest, true);

const ok = getPriceLines({ property_status: "For Sale", price_etb: 10_000_000, price_usd: 76923 });
assert.equal(ok.onRequest, false);
assert.match(ok.etb, /ETB/);

// JP3087205: equal living/land must not show ~$3/m²
const jp3087205 = {
  property_type: "House",
  title: "6 Bedroom House To Let",
  property_status: "For Rent",
  price_usd: 3931,
  price_etb: 500000,
  property_size_m2: 1300,
  land_area_m2: 1300
};
assert.equal(livingAreaM2(jp3087205), null);
assert.equal(areaM2ForPricing(jp3087205), 1300);
assert.equal(pricePerSqm(jp3087205), null);
assert.equal(formatPricePerSqm(jp3087205), null);
assert.equal(formatLivingArea(jp3087205), null);

// Plot-only house rent uses the published plot, and shows a rent above the $8 floor.
const plotOnly = {
  property_type: "House",
  title: "4 Bedroom House To Let",
  property_status: "For Rent",
  price_usd: 10011,
  price_etb: 1648000,
  property_size_m2: null,
  land_area_m2: 560
};
assert.equal(formatLivingArea(plotOnly), null);
assert.equal(areaM2ForPricing(plotOnly), 560);
assert.equal(pricePerSqm(plotOnly), 18);

// Valid rent PPS still works
const apt = {
  property_type: "Apartment",
  title: "2 Bed",
  property_status: "For Rent",
  price_usd: 1200,
  price_etb: 150000,
  property_size_m2: 100
};
assert.equal(pricePerSqm(apt), 12);
assert.match(formatPricePerSqm(apt), /\$12/);

// JP3171895 furnishing from description
assert.equal(
  isFurnished({
    furnished: false,
    title: "Cozy 3-Bedroom Unfurnished Apartment",
    description: "premium furnishings and excellent lighting"
  }),
  true
);

// JP3077843: lone chip should not force furnished when flag/desc say otherwise
assert.equal(
  isFurnished({
    furnished: false,
    title: "5 Bedroom House To Let",
    description: "A soulful early 1970s double house"
  }),
  false
);

console.log("pricing.test.js ok");

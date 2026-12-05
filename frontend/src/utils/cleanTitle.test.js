import assert from "node:assert/strict";
import { cleanTitle } from "./cleanTitle.js";

assert.equal(cleanTitle("For rent – Bole, 9322858 bedrooms, 225588 baths"), "For rent – Bole");
assert.equal(cleanTitle("3 bedroom apartment in Bole, Addis Ababa"), "3 bedroom apartment in Bole");
assert.equal(cleanTitle("House For Rent House For Rent Gotera"), "House For Rent Gotera");
assert.equal(
  cleanTitle("Building For Rent Hotel Building For Rent Lancha"),
  "Building For Rent Hotel Lancha"
);

console.log("cleanTitle.test.js OK");

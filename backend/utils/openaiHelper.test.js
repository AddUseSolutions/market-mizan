const test = require("node:test");
const assert = require("node:assert/strict");
const { stripLocationFromSummary } = require("./openaiHelper");

test("stripLocationFromSummary drops street, woreda, and sub-city", () => {
  const cleaned = stripLocationFromSummary(
    "Bright 3 bedroom house in Bole near Woreda 03, house no 12. Furnished."
  );
  assert.equal(cleaned, "Bright 3 bedroom house. Furnished.");
  assert.doesNotMatch(cleaned, /bole|woreda|house no|addis/i);
});

test("stripLocationFromSummary keeps room facts", () => {
  const cleaned = stripLocationFromSummary("2 bedrooms, 1 bathroom, 85 m², furnished.");
  assert.equal(cleaned, "2 bedrooms, 1 bathroom, 85 m², furnished.");
});

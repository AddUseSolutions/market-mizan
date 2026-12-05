const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { parseNbeUsdEtb, getEtbPerUsd, getFxStatus, applyUsdPricing, isCorruptJustPropertyPricing } = require("./fxRate");

describe("NBE FX parse", () => {
  it("reads USD/ETB from the Frankfurter NBE array", () => {
    const parsed = parseNbeUsdEtb([
      { date: "2026-11-02", base: "USD", quote: "EUR", rate: 0.89 },
      { date: "2026-11-02", base: "USD", quote: "ETB", rate: 160.9988 }
    ]);
    assert.equal(parsed.rate, 160.9988);
    assert.equal(parsed.date, "2026-11-02");
  });

  it("rejects nonsense rates", () => {
    assert.equal(parseNbeUsdEtb([{ base: "USD", quote: "ETB", rate: 1 }]), null);
  });

  it("keeps a real Just Property birr pair instead of recomputing it", () => {
    const row = {
      source_website: "just.property",
      property_status: "For Rent",
      price: 649923.76,
      price_etb: 649923.76,
      price_usd: 3947.88,
      fx_rate_etb_usd: 164.6,
      fx_rate_date: "2026-11-01"
    };
    assert.equal(isCorruptJustPropertyPricing(row), false);
    const out = applyUsdPricing(row, 161.49);
    assert.equal(out.price_usd, 3947.88);
    assert.equal(out.price_etb, 649923.76);
    assert.equal(out.fx_rate_etb_usd, 164.6);
  });

  it("still treats a ZAR amount stored as ETB as corrupt", () => {
    assert.equal(
      isCorruptJustPropertyPricing({
        source_website: "just.property",
        price_etb: 16000,
        price_usd: 123,
        fx_rate_etb_usd: 130
      }),
      true
    );
  });

  it("falls back until a live rate is cached", () => {
    const rate = getEtbPerUsd();
    assert.ok(rate >= 150);
    const status = getFxStatus();
    assert.equal(status.etbPerUsd, rate);
  });
});

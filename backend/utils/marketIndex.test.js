const test = require("node:test");
const assert = require("node:assert/strict");
const {
  classifyPropertyJs,
  pctChange,
  momPpsPct,
  tickerFromReport,
  buildMonthlyAnalysis,
  PRIMARY_CLASSES
} = require("./marketIndex");

test("classifyPropertyJs maps messy provider labels into analysis classes", () => {
  assert.equal(classifyPropertyJs({ property_type: "Apartment For Rent", title: "" }), "apartment");
  assert.equal(classifyPropertyJs({ property_type: "Condo", title: "Bole" }), "apartment");
  assert.equal(classifyPropertyJs({ property_type: "G+2 House", title: "Villa" }), "house");
  assert.equal(classifyPropertyJs({ property_type: "Residential Land", title: "Plot" }), "land");
  assert.equal(classifyPropertyJs({ property_type: "Office space", title: "" }), "office");
  assert.equal(classifyPropertyJs({ property_type: "Shop / Retail", title: "" }), "shop");
  assert.equal(classifyPropertyJs({ property_type: "Warehouse", title: "" }), "other");
});

test("pctChange returns relative change or null when previous is missing", () => {
  assert.equal(pctChange(110, 100), 0.1);
  assert.equal(pctChange(90, 100), -0.1);
  assert.equal(pctChange(100, 0), null);
  assert.equal(pctChange(100, null), null);
});

test("momPpsPct hides absolute moves above 20 percent for USD and ETB", () => {
  assert.equal(momPpsPct(110, 100), 0.1);
  assert.equal(momPpsPct(120, 100), 0.2);
  assert.equal(momPpsPct(121, 100), null);
  assert.equal(momPpsPct(79, 100), null);
  assert.equal(momPpsPct(80, 100), -0.2);
});

test("tickerFromReport filters to one class/mode and ranks top districts by listing volume", () => {
  const report = {
    generatedAt: "2026-10-17T00:00:00.000Z",
    compareDate: "2026-09-17",
    indexes: [
      { district: "Lideta", property_class: "apartment", listing_mode: "rent", listing_count: 10, avg_pps_usd: 8, mom_pps_pct: 0.02, mom_count_pct: 0.1 },
      { district: "Bole", property_class: "apartment", listing_mode: "rent", listing_count: 40, avg_pps_usd: 14, mom_pps_pct: -0.03, mom_count_pct: 0.05 },
      { district: "Bole", property_class: "house", listing_mode: "rent", listing_count: 12, avg_pps_usd: 20, mom_pps_pct: 0, mom_count_pct: 0 },
      { district: "Yeka", property_class: "apartment", listing_mode: "sale", listing_count: 5, avg_pps_usd: 900, mom_pps_pct: null, mom_count_pct: null }
    ]
  };
  const ticker = tickerFromReport(report, { propertyClass: "apartment", listingMode: "rent" });
  assert.equal(ticker.propertyClass, "apartment");
  assert.equal(ticker.listingMode, "rent");
  assert.equal(ticker.items.length, 2);
  assert.equal(ticker.items[0].district, "Bole");
  assert.equal(ticker.items[0].listingCount, 40);
});

test("tickerFromReport keeps priced house-rent districts that are not the busiest", () => {
  const report = {
    indexes: [
      { district: "Bole", property_class: "house", listing_mode: "rent", listing_count: 200, with_pps: 0, avg_pps_usd: null },
      { district: "Kirkos", property_class: "house", listing_mode: "rent", listing_count: 140, with_pps: 1, avg_pps_usd: 30 },
      { district: "Yeka", property_class: "house", listing_mode: "rent", listing_count: 82, with_pps: 40, avg_pps_usd: 24.59 },
      { district: "Lideta", property_class: "house", listing_mode: "rent", listing_count: 18, with_pps: 4, avg_pps_usd: 9.1 },
      { district: "Nifas Silk-Lafto", property_class: "house", listing_mode: "rent", listing_count: 22, with_pps: 3, avg_pps_usd: 16 }
    ],
    monthly: {
      datasets: {
        "house|rent": {
          districts: [
            { district: "Bole", listing_count: 200, avg_pps_usd: null },
            { district: "Yeka", listing_count: 82, avg_pps_usd: 24.59 }
          ]
        }
      }
    }
  };
  const ticker = tickerFromReport(report, { propertyClass: "house", listingMode: "rent" });
  assert.deepEqual(
    ticker.items.map((i) => i.district),
    ["Yeka", "Lideta", "Nifas Silk-Lafto"]
  );
  assert.equal(ticker.datasets.length, PRIMARY_CLASSES.length * 2);
  assert.equal(ticker.datasets[0].listingMode, "rent");
  assert.equal(ticker.datasets[1].propertyClass, "house");
});

test("buildMonthlyAnalysis compares calendar months and overlays live current month", () => {
  const history = [
    {
      month: "2026-09",
      district: "Bole",
      property_class: "apartment",
      listing_mode: "rent",
      listing_count: 100,
      with_pps: 80,
      avg_pps_usd: 10,
      avg_price_usd: 800
    },
    {
      month: "2026-09",
      district: "Kirkos",
      property_class: "apartment",
      listing_mode: "rent",
      listing_count: 50,
      with_pps: 40,
      avg_pps_usd: 12,
      avg_price_usd: 700
    },
    {
      month: "2026-10",
      district: "Bole",
      property_class: "apartment",
      listing_mode: "rent",
      listing_count: 90,
      with_pps: 70,
      avg_pps_usd: 9,
      avg_price_usd: 750
    }
  ];
  const live = [
    {
      district: "Bole",
      property_class: "apartment",
      listing_mode: "rent",
      listing_count: 110,
      with_pps: 90,
      avg_pps_usd: 11,
      avg_price_usd: 820
    },
    {
      district: "Kirkos",
      property_class: "apartment",
      listing_mode: "rent",
      listing_count: 55,
      with_pps: 45,
      avg_pps_usd: 13,
      avg_price_usd: 710
    }
  ];
  const monthly = buildMonthlyAnalysis(history, live, "2026-10");
  const ds = monthly.datasets["apartment|rent"];
  assert.equal(monthly.previousMonth, "2026-09");
  assert.deepEqual(ds.months, ["2026-09", "2026-10"]);
  assert.equal(ds.districts.find((d) => d.district === "Bole").listing_count, 110);
  assert.ok(Math.abs(ds.districts.find((d) => d.district === "Bole").mom_pps_pct - 0.1) < 1e-9);
  assert.equal(ds.citywide.length, 2);
  assert.equal(ds.citywide[1].listing_count, 165);
  assert.ok(ds.summary.mom_count_pct != null);
});

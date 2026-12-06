const assert = require("assert");

process.env.ANTI_SCRAPE_ALLOW_IPS = "216.10.241.42,43.225.55.205";
process.env.EPM_SYNC_API_KEY = "21250a622bd7b764ee243f05ddaf2003a4cbac803437b77b";
delete process.env.PARTNER_REQUIRE_KEY;

const {
  looksLikeBrowser,
  isPartnerRequest,
  antiScrapeListings,
  requirePartner,
  clientIp
} = require("./antiScrape");

assert.equal(looksLikeBrowser("Mozilla/5.0 (Macintosh) Chrome/120.0.0.0 Safari/537.36"), true);
assert.equal(looksLikeBrowser("python-requests/2.31.0"), false);
assert.equal(looksLikeBrowser("curl/8.0.0"), false);

// Key OR IP (Benjam contract)
assert.equal(
  isPartnerRequest({
    ip: "43.225.55.205",
    get: () => "",
    query: {}
  }),
  true
);
assert.equal(
  isPartnerRequest({
    ip: "1.2.3.4",
    get: (h) =>
      h === "x-mizan-partner-key" ? "21250a622b-d7b764ee243f05ddaf2003a4cbac803437b77b" : "",
    query: {}
  }),
  true
);
assert.equal(
  isPartnerRequest({
    ip: "9.9.9.9",
    get: () => "",
    query: {}
  }),
  false
);

// CF-Connecting-IP preferred
assert.equal(
  clientIp({
    get: (h) => (String(h).toLowerCase() === "cf-connecting-ip" ? "43.225.55.205" : ""),
    ip: "10.0.0.1"
  }),
  "43.225.55.205"
);

// Without a trusted edge, a spoofed CF-Connecting-IP is ignored
process.env.TRUST_FORWARDED_IP_HEADERS = "false";
assert.equal(
  clientIp({
    get: (h) => (String(h).toLowerCase() === "cf-connecting-ip" ? "43.225.55.205" : ""),
    ip: "10.0.0.1"
  }),
  "10.0.0.1"
);
delete process.env.TRUST_FORWARDED_IP_HEADERS;

let nextCalled = false;
antiScrapeListings(
  {
    ip: "9.9.9.9",
    get: (h) => {
      if (h.toLowerCase() === "user-agent") return "curl/8.0";
      if (h === "x-mizan-partner-key") return "21250a622bd7b764ee243f05ddaf2003a4cbac803437b77b";
      return "";
    },
    query: {}
  },
  { setHeader() {}, status() { return { json() {} }; } },
  () => {
    nextCalled = true;
  }
);
assert.equal(nextCalled, true);

nextCalled = false;
let status = null;
requirePartner(
  { ip: "9.9.9.9", get: () => "", query: {} },
  {
    setHeader() {},
    status(code) {
      status = code;
      return { json() {} };
    }
  },
  () => {
    nextCalled = true;
  }
);
assert.equal(nextCalled, false);
assert.equal(status, 401);

console.log("antiScrape.test.js OK");

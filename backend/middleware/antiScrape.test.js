const assert = require("assert");
const { looksLikeBrowser, isPartnerRequest, antiScrapeListings } = require("./antiScrape");

assert.equal(looksLikeBrowser("Mozilla/5.0 (Macintosh) Chrome/120.0.0.0 Safari/537.36"), true);
assert.equal(looksLikeBrowser("python-requests/2.31.0"), false);
assert.equal(looksLikeBrowser("curl/8.0.0"), false);

process.env.ANTI_SCRAPE_ALLOW_IPS = "216.10.241.42";
process.env.EPM_SYNC_API_KEY = "test-epm-key-xyz";

assert.equal(
  isPartnerRequest({
    ip: "216.10.241.42",
    get: () => "",
    query: {}
  }),
  true
);
assert.equal(
  isPartnerRequest({
    ip: "1.2.3.4",
    get: (h) => (h === "x-mizan-partner-key" ? "test-epm-key-xyz" : ""),
    query: {}
  }),
  true
);
assert.equal(
  isPartnerRequest({
    ip: "1.2.3.4",
    get: () => "python-requests/2.31.0",
    query: {}
  }),
  false
);

let status = null;
let nextCalled = false;
antiScrapeListings(
  {
    ip: "216.10.241.42",
    get: (h) => (h.toLowerCase() === "user-agent" ? "python-requests/2.31.0" : ""),
    query: {}
  },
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
assert.equal(nextCalled, true);
assert.equal(status, null);

nextCalled = false;
status = null;
antiScrapeListings(
  {
    ip: "9.9.9.9",
    get: (h) => (h.toLowerCase() === "user-agent" ? "python-requests/2.31.0" : ""),
    query: {}
  },
  {
    setHeader() {},
    status(code) {
      status = code;
      return {
        json(body) {
          assert.equal(body.message, "Forbidden");
        }
      };
    }
  },
  () => {
    nextCalled = true;
  }
);
assert.equal(nextCalled, false);
assert.equal(status, 403);

console.log("antiScrape.test.js OK");

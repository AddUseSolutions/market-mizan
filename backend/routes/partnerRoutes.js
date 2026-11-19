/**
 * Read-only partner sync API (EPM).
 * Auth: X-Mizan-Partner-Key or allowlisted IP — no browser UA required.
 */
const express = require("express");
const { requirePartner } = require("../middleware/antiScrape");
const { getPartnerListings } = require("../controllers/partnerController");

const router = express.Router();

router.get("/listings", requirePartner, getPartnerListings);

module.exports = router;

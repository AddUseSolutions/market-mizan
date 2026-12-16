const express = require("express");
const rateLimit = require("express-rate-limit");
const { requireAuth, requireAdmin, checkRole } = require("../middleware/auth");
const { getDashboardStats } = require("../controllers/dashboardController");
const { ROLES } = require("../constants/roles");
const {
  getMarketIndices,
  exportProperties,
  refreshMarketIndex,
  rebuildMarketIndex
} = require("../controllers/marketIndexController");
const {
  getSubmissions,
  getSubmissionById,
  updateSubmission,
  publishSubmission,
  rejectSubmission,
  verifyProperty,
  deactivateProperty,
  getNeighborhoodStats,
  runMaintenance,
  resetCrawledForRescrape,
  assignJustPropertyToEpm,
  repairJustPropertyImagesHandler,
  repairRealEthioImagesHandler,
  repairExpatImagesHandler,
  repairListingStatusesHandler,
  repairListingPricesHandler,
  dedupeJustPropertyHandler,
  importHoblenHandler,
  getListingInventory
} = require("../controllers/adminController");
const { runScraperNow, getStats, getScrapeLogs, getSources } = require("../controllers/metaController");
const { getListingMap } = require("../controllers/listingMapController");
const {
  listUsers,
  createUserInvite,
  updateBrokerProfile,
  resendUserInvite
} = require("../controllers/userAdminController");

const router = express.Router();
const adminLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false });

router.use(adminLimiter);

router.get(
  "/dashboard-stats",
  requireAuth,
  checkRole(ROLES.ADMIN, ROLES.AGENCY_BROKER, ROLES.PREMIUM_BUYER, ROLES.PRIVATE_LANDLORD),
  getDashboardStats
);

router.get(
  "/export/properties.csv",
  requireAuth,
  checkRole(ROLES.ADMIN, ROLES.PREMIUM_BUYER),
  exportProperties
);

router.get("/market-indices", requireAuth, requireAdmin, getMarketIndices);

router.use(requireAuth, requireAdmin);

router.post("/market-index/refresh", refreshMarketIndex);
router.post("/market-index/rebuild", rebuildMarketIndex);

router.get("/submissions", getSubmissions);
router.get("/submissions/:id", getSubmissionById);
router.patch("/submissions/:id", updateSubmission);
router.post("/submissions/:id/publish", publishSubmission);
router.post("/submissions/:id/reject", rejectSubmission);
router.post("/properties/:property_id/verify", verifyProperty);
router.post("/properties/:property_id/deactivate", deactivateProperty);
router.patch("/properties/:property_id", async (req, res, next) => {
  try {
    const { applyAdminEdit } = require("../utils/adminPropertyEdit");
    const result = await applyAdminEdit(req.params.property_id, req.body || {});
    res.json({ ok: true, ...result });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
});
router.get("/neighborhoods", getNeighborhoodStats);
router.post("/maintenance", runMaintenance);
router.post("/reset-crawled-for-rescrape", resetCrawledForRescrape);
router.post("/assign-just-property-to-epm", assignJustPropertyToEpm);
router.post("/repair-just-property-images", repairJustPropertyImagesHandler);
router.post("/repair-realethio-images", repairRealEthioImagesHandler);
router.post("/repair-expat-images", repairExpatImagesHandler);
router.post("/repair-listing-statuses", repairListingStatusesHandler);
router.post("/repair-listing-prices", repairListingPricesHandler);
router.post("/dedupe-just-property", dedupeJustPropertyHandler);
router.post("/import-hoblen", importHoblenHandler);
router.get("/listing-inventory", getListingInventory);
router.get("/listing-map", getListingMap);
router.get("/inquiries", async (req, res, next) => {
  try {
    const { listRecentInquiries } = require("../utils/inquiryStore");
    const inquiries = await listRecentInquiries(req.query.limit);
    res.json({ inquiries });
  } catch (error) {
    next(error);
  }
});
router.get("/stats", getStats);
router.get("/scrape-logs", getScrapeLogs);
router.get("/sources", getSources);
router.post("/run-scraper", runScraperNow);

router.get("/users", listUsers);
router.post("/users/invite", createUserInvite);
router.patch("/users/:id/broker-profile", updateBrokerProfile);
router.post("/users/:id/resend-invite", resendUserInvite);

module.exports = router;

const express = require("express");
const rateLimit = require("express-rate-limit");
const c = require("../controllers/phase1Controller");
const { requireAuth, requireAdmin } = require("../middleware/auth");

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Separate budgets per step, answered as JSON so the form can say what happened.
// Per-number limits (resend wait, 5 codes/hour, 3 tries) are enforced in the controller.
const limited = (max) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ code: "rate_limited", message: "Too many attempts. Please wait 15 minutes and try again." })
  });
const otpRequestLimiter = limited(15);
const otpVerifyLimiter = limited(30);
const registerLimiter = limited(30);

router.get("/config", c.config);
router.post("/otp/request", otpRequestLimiter, wrap(c.requestOtp));
router.post("/otp/verify", otpVerifyLimiter, wrap(c.verifyOtp));
router.post("/register", registerLimiter, wrap(c.register));

router.get("/me", requireAuth, wrap(c.me));
router.get("/admin/alert-requests", requireAuth, requireAdmin, wrap(c.adminAlertRequests));
router.post("/admin/alerts/run", requireAuth, requireAdmin, wrap(c.adminRunAlerts));
router.get("/admin/alerts/preview/:userId", requireAuth, requireAdmin, wrap(c.adminAlertPreview));
router.get("/alerts/unsubscribe", wrap(c.alertsUnsubscribe));
router.post("/alerts/unsubscribe", wrap(c.alertsUnsubscribe));
router.patch("/me", requireAuth, wrap(c.updateMe));
router.put("/me/roles/:role", requireAuth, wrap(c.upsertRole));
router.post("/me/consents", requireAuth, wrap(c.setConsent));
router.get("/me/search-profiles", requireAuth, wrap(c.listSearchProfiles));
router.post("/me/search-profiles", requireAuth, wrap(c.createSearchProfile));
router.put("/me/search-profiles/:id", requireAuth, wrap(c.updateSearchProfile));
router.delete("/me/search-profiles/:id", requireAuth, wrap(c.deleteSearchProfile));

module.exports = router;

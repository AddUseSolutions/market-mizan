const express = require("express");
const rateLimit = require("express-rate-limit");
const c = require("../controllers/phase1Controller");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false });

router.get("/config", c.config);
router.post("/otp/request", otpLimiter, wrap(c.requestOtp));
router.post("/otp/verify", otpLimiter, wrap(c.verifyOtp));
router.post("/register", otpLimiter, wrap(c.register));

router.get("/me", requireAuth, wrap(c.me));
router.patch("/me", requireAuth, wrap(c.updateMe));
router.put("/me/roles/:role", requireAuth, wrap(c.upsertRole));
router.post("/me/consents", requireAuth, wrap(c.setConsent));
router.get("/me/search-profiles", requireAuth, wrap(c.listSearchProfiles));
router.post("/me/search-profiles", requireAuth, wrap(c.createSearchProfile));
router.put("/me/search-profiles/:id", requireAuth, wrap(c.updateSearchProfile));
router.delete("/me/search-profiles/:id", requireAuth, wrap(c.deleteSearchProfile));

module.exports = router;

const express = require("express");
const rateLimit = require("express-rate-limit");
const { register, login, me, listRoles, setPasswordFromInvite, validateInviteToken, forgotPassword, changePassword } = require("../controllers/authController");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false
});

router.post("/auth/register", authLimiter, register);
router.post("/auth/login", authLimiter, login);
router.post("/auth/set-password", authLimiter, setPasswordFromInvite);

// Tighter limit: each request can send an email.
const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many reset requests. Please try again in 15 minutes." }
});
router.post("/auth/forgot-password", resetLimiter, forgotPassword);
router.get("/auth/invite/validate", validateInviteToken);
router.get("/auth/me", requireAuth, me);
router.post("/auth/password", authLimiter, requireAuth, changePassword);
router.get("/auth/roles", listRoles);

module.exports = router;

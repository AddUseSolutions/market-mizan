const path = require("path");
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const propertyRoutes = require("./routes/propertyRoutes");
const contactRoutes = require("./routes/contactRoutes");
const metaRoutes = require("./routes/metaRoutes");
const authRoutes = require("./routes/authRoutes");
const listingRoutes = require("./routes/listingRoutes");
const adminRoutes = require("./routes/adminRoutes");
const roleRoutes = require("./routes/roles");
const communityRoutes = require("./routes/communityRoutes");
const mediaRoutes = require("./routes/mediaRoutes");
const { ensureMediaSchema, migrateInlineImages } = require("./utils/mediaStore");
const errorHandler = require("./middleware/errorHandler");
const {
  ensurePropertiesSchema,
  ensureUsersSchema,
  ensureListingSubmissionsSchema,
  ensureInquiriesSchema,
  ensureFeedbackSchema,
  ensureHolisticLeadsSchema,
  ensureSourcesSeed
} = require("./db/ensureSchema");
const { ensureRbacSchema } = require("./db/ensureRbacSchema");
const { ensureInviteSchema } = require("./utils/userInvites");

if (process.env.NODE_ENV === "production" && !process.env.JWT_SECRET) {
  console.error("FATAL: JWT_SECRET must be set in production.");
  process.exit(1);
}

const app = express();
const PORT = Number(process.env.PORT || 3001);
const frontendOrigin = process.env.FRONTEND_URL || "http://localhost:5173";
const allowedOrigins = [frontendOrigin, "https://mmizan.com", "https://www.mmizan.com"];

// Cloudflare → Render: trust forwarded client IP (and read CF-Connecting-IP in antiScrape).
// Coolify behind Traefik only: set TRUST_PROXY_HOPS=1.
const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS || "2", 10);
app.set("trust proxy", Number.isFinite(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 2);
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
  })
);
app.use(
  cors({
    origin: process.env.FRONTEND_URL ? allowedOrigins : true,
    credentials: false
  })
);
app.use(express.json({ limit: "2mb" }));
app.use("/uploads", express.static(path.join(__dirname, "..", "uploads"), { maxAge: "7d" }));
// Mounted before the /api rate limiter: one gallery view already fetches many images.
app.use("/api/media", mediaRoutes);
const { collectRouter, reportRouter } = require("./routes/analyticsRoutes");
app.use("/api/a", collectRouter);
app.use("/api/admin/analytics", reportRouter);

const { attachPartnerFlag, logPartnerConfig } = require("./middleware/antiScrape");
// Partner key/IP must be recognized before rate limits or UA anti-scrape.
app.use(attachPartnerFlag);

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => Boolean(req.mizanPartner)
});
app.use("/api", limiter);

const healthJson = { status: "ok" };
app.get("/health", async (req, res) => {
  // Shallow by default so Render readiness stays fast; ?db=1 for deeper checks.
  if (!/^(1|true|yes)$/i.test(String(req.query.db || ""))) {
    return res.json(healthJson);
  }
  try {
    const { query } = require("./db/connection");
    await query("SELECT 1 AS ok");
    return res.json({ ...healthJson, db: "ok" });
  } catch (e) {
    return res.status(503).json({ status: "degraded", db: e.message || "error" });
  }
});
app.get("/", (req, res) => res.json(healthJson));
app.use("/api/properties", propertyRoutes);
app.use("/api/partner", require("./routes/partnerRoutes"));
app.use("/api", contactRoutes);
app.use("/api", metaRoutes);
app.use("/api", authRoutes);
app.use("/api", listingRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/roles", roleRoutes);
app.use("/api/community", communityRoutes);
// Phase 1 (registration, profiles, consents) — only where explicitly enabled
const phase1Enabled = /^(1|true|yes)$/i.test(String(process.env.PHASE1_ENABLED || ""));
if (phase1Enabled) app.use("/api/p1", require("./routes/phase1Routes"));
app.use(errorHandler);

(async () => {
  // Bind the port first so Render health checks pass during schema warm-up.
  await new Promise((resolve) => {
    app.listen(PORT, () => {
      console.log(`Market Mizan API läuft auf Port ${PORT}`);
      try {
        logPartnerConfig();
      } catch (_) {
        /* ignore */
      }
      resolve();
    });
  });

  try {
    await ensurePropertiesSchema();
    await ensureUsersSchema();
    await ensureRbacSchema();
    await ensureInviteSchema();
    await ensureListingSubmissionsSchema();
    await ensureInquiriesSchema();
    await ensureFeedbackSchema();
    await ensureHolisticLeadsSchema();
    await ensureSourcesSeed();
    await ensureMediaSchema();
    if (phase1Enabled) {
      await require("./db/ensurePhase1Schema").ensurePhase1Schema();
      require("./utils/alertJob").startAlertScheduler();
    }
    const { ensureAnalyticsSchema, purgeOldAnalytics } = require("./utils/analyticsStore");
    ensureAnalyticsSchema()
      .then(() => {
        const purge = () => purgeOldAnalytics().catch((e) => console.error("Analytics purge failed:", e.message));
        purge();
        setInterval(purge, 24 * 3600 * 1000).unref();
      })
      .catch((e) => console.error("Analytics schema failed:", e.message));
    const { startFxRateRefresh } = require("./utils/fxRate");
    startFxRateRefresh();
    const { ensureMarketIndexSchema, startMarketIndexSnapshots } = require("./utils/marketIndex");
    ensureMarketIndexSchema()
      .then(() => startMarketIndexSnapshots())
      .catch((e) => console.error("Market index schema failed:", e.message));
    const { ensurePublishedSubmissionsVerified } = require("./utils/publishListing");
    ensurePublishedSubmissionsVerified().catch((e) => console.error("Verified backfill failed:", e.message));
    migrateInlineImages().catch((e) => console.error("Inline image migration failed:", e.message));
    const { backfillCanonicalAreas } = require("./db/backfillCanonicalAreas");
    backfillCanonicalAreas().catch((e) => console.error("Canonical area backfill failed:", e.message));
    require("./utils/verifyScrapedGalleries").startGalleryVerification();
    const { ensureMailTriageSchema } = require("./utils/inquiryStore");
    const { startInboxPoller } = require("./utils/inboxPoller");
    ensureMailTriageSchema()
      .then(() => startInboxPoller())
      .catch((e) => console.error("Mail triage failed:", e.message));
    const { ensureHoblenPreviewSeed, applyCatalogCorrections } = require("./utils/importHoblen");
    ensureHoblenPreviewSeed()
      .then((result) => {
        if (result?.skipped) {
          console.log(`Hoblen preview seed skipped (${result.reason}${result.count != null ? `: ${result.count}` : ""}).`);
        } else {
          console.log(
            `Hoblen preview seed: discovered=${result.discovered} inserted=${result.inserted} updated=${result.updated} failed=${result.failed}`
          );
        }
      })
      .catch((e) => console.error("Hoblen preview seed failed:", e.message))
      .finally(() => {
        applyCatalogCorrections().catch((e) => console.error("Catalog corrections failed:", e.message));
      });
    if (/^(1|true|yes)$/i.test(process.env.JUSTPROPERTY_REPAIR_PRICES_ON_START || "")) {
      const { query } = require("./db/connection");
      const { repairJustPropertyPricingAsync, needsJustPropertyApiRepair } = require("./utils/fxRate");
      query(`SELECT * FROM properties WHERE source_website = 'just.property' AND is_active = TRUE`)
        .then(async ([rows]) => {
          let updated = 0;
          for (const row of rows) {
            if (!needsJustPropertyApiRepair(row)) continue;
            const fixed = await repairJustPropertyPricingAsync(row);
            if (!fixed.price_usd || !fixed.price_etb) continue;
            await query(
              `UPDATE properties SET price = ?, price_etb = ?, price_usd = ?,
               fx_rate_zar_usd = ?, fx_rate_etb_usd = ?, fx_rate_date = ?, currency = 'ETB'
               WHERE id = ?`,
              [
                fixed.price_etb,
                fixed.price_etb,
                fixed.price_usd,
                fixed.fx_rate_zar_usd,
                fixed.fx_rate_etb_usd,
                fixed.fx_rate_date,
                row.id
              ]
            );
            updated += 1;
          }
          if (updated) console.log(`Just Property price repair: ${updated} rows updated.`);
        })
        .catch((e) => console.error("Just Property price repair failed:", e.message));
    }
  } catch (e) {
    console.error("DB-Schema:", e.message);
  }
})();

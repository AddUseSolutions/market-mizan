/** Phase 1 constants shared by registration and account endpoints. */

const P1_ROLES = Object.freeze(["seeker", "owner", "agent", "developer", "service_provider"]);

/** Roles that must give an email address at sign-up. */
const EMAIL_REQUIRED_ROLES = Object.freeze(["agent", "developer", "service_provider"]);

/** users.role for older parts of the app (dashboards, permissions). */
const LEGACY_ROLE_FOR = Object.freeze({
  seeker: "STANDARD_USER",
  owner: "PRIVATE_LANDLORD",
  agent: "AGENCY_BROKER",
  developer: "AGENCY_BROKER",
  service_provider: "STANDARD_USER"
});

/** Version of the consent texts shown at step 4. Bump when the wording changes. */
const CONSENT_TEXT_VERSION = "2026-12-p1-draft";

const CONSENT_TYPES = Object.freeze([
  "terms",
  "channel_telegram",
  "channel_whatsapp",
  "channel_sms",
  "channel_email",
  "marketing"
]);

const PROPERTY_TYPES = Object.freeze(["apartment", "house_villa", "condominium", "studio", "commercial"]);
const TIMINGS = Object.freeze(["within_1_month", "1_3_months", "3_6_months", "later"]);
const FURNISHING = Object.freeze(["furnished", "semi_furnished", "unfurnished", "any"]);
const MAX_SEARCH_PROFILES = 5;

const OTP = Object.freeze({
  validMinutes: 10,
  maxAttempts: 3,
  lockMinutes: 15,
  resendSeconds: 60,
  maxPerHour: 5
});

module.exports = {
  P1_ROLES,
  EMAIL_REQUIRED_ROLES,
  LEGACY_ROLE_FOR,
  CONSENT_TEXT_VERSION,
  CONSENT_TYPES,
  PROPERTY_TYPES,
  TIMINGS,
  FURNISHING,
  MAX_SEARCH_PROFILES,
  OTP
};

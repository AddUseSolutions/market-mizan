const bcrypt = require("bcryptjs");
/**
 * Phase 1: phone-first registration, roles, consents, search profiles.
 * Mounted under /api/p1 when PHASE1_ENABLED=true.
 */
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { query } = require("../db/connection");
const { normalizeRole } = require("../constants/roles");
const { normalizePhone, isEthiopianNumber, maskPhone } = require("../utils/phone");
const { deliverOtp, deliveryMode, channelsAvailable, maskEmail } = require("../utils/otpDelivery");
const {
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
} = require("../constants/phase1");

const secret = () => process.env.JWT_SECRET || "dev-secret-change-me";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function fail(res, status, code, message, extra = {}) {
  return res.status(status).json({ code, message, ...extra });
}

function clientIp(req) {
  return String(req.ip || "").replace(/^::ffff:/, "").slice(0, 64);
}

function hashCode(phone, code) {
  return crypto.createHmac("sha256", secret()).update(`${phone}:${code}`).digest("hex");
}

function newCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, "0");
}

function lang(value) {
  return value === "am" ? "am" : "en";
}

async function rolesOf(userId) {
  const [rows] = await query(
    "SELECT role, profile, completed_at FROM user_role_memberships WHERE user_id = ? ORDER BY created_at",
    [userId]
  );
  return rows;
}

async function tokenFor(user) {
  const roles = (await rolesOf(user.id)).map((r) => r.role);
  const payload = {
    id: user.id,
    email: user.email || null,
    phone: user.phone_e164 || null,
    role: normalizeRole(user.role),
    roles,
    firstName: user.first_name || user.full_name || null,
    lastName: user.last_name || null,
    language: user.language || "en",
    isActive: user.is_active !== false,
    createdAt: user.created_at
  };
  const token = jwt.sign(payload, secret(), { expiresIn: "30d" });
  return { token, user: payload };
}

// ---------- config ----------

exports.config = (req, res) => {
  res.json({
    enabled: true,
    otpMode: deliveryMode(),
    channels: channelsAvailable(),
    // Alert channels that actually send today (others are stored as consent and switched on later).
    alertChannels: require("../utils/alertJob").alertsEnabled() || deliveryMode() === "mock" ? ["email"] : [],
    roles: P1_ROLES,
    consentVersion: CONSENT_TEXT_VERSION,
    otp: OTP
  });
};

// ---------- one-time codes ----------

exports.requestOtp = async (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  const channel = ["telegram", "whatsapp", "email"].includes(req.body?.channel) ? req.body.channel : "sms";
  if (!phone) return fail(res, 400, "invalid_phone", "Please enter a valid mobile number.");
  if (!channelsAvailable().includes(channel)) {
    return fail(res, 503, "channel_unavailable", "This channel is not available yet.");
  }

  // Code by email: existing accounts get it at the email on file, new ones at the email they enter.
  let targetEmail = null;
  if (channel === "email") {
    const [acc] = await query("SELECT email FROM users WHERE phone_e164 = ? LIMIT 1", [phone]);
    if (acc[0]) {
      targetEmail = acc[0].email || null;
      if (!targetEmail) {
        return fail(res, 400, "no_email_on_file", "This account has no email address. Please choose another way to get the code.");
      }
    } else {
      targetEmail = String(req.body?.email || "").trim().toLowerCase();
      if (!EMAIL_RE.test(targetEmail)) {
        return fail(res, 400, "email_format", "Please enter a valid email address.", { errors: { email: "email_format" } });
      }
      const [dup] = await query("SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1", [targetEmail]);
      if (dup[0]) {
        return fail(res, 409, "email_exists", "This email is already used by another account.", { errors: { email: "email_exists" } });
      }
    }
  }

  const [locks] = await query(
    "SELECT locked_until FROM phone_otp_locks WHERE phone_e164 = ? AND locked_until > NOW()",
    [phone]
  );
  if (locks[0]) {
    return fail(res, 429, "locked", "Too many wrong codes. Please wait before trying again.", {
      lockedUntil: locks[0].locked_until
    });
  }

  const [recent] = await query(
    `SELECT COUNT(*)::int AS n, MAX(created_at) AS last
     FROM phone_otps WHERE phone_e164 = ? AND created_at > NOW() - INTERVAL '1 hour'`,
    [phone]
  );
  const last = recent[0]?.last ? new Date(recent[0].last) : null;
  if (last && Date.now() - last.getTime() < OTP.resendSeconds * 1000) {
    return fail(res, 429, "too_soon", "Please wait a moment before requesting a new code.", {
      retryAfterSeconds: Math.ceil(OTP.resendSeconds - (Date.now() - last.getTime()) / 1000)
    });
  }
  if ((recent[0]?.n || 0) >= OTP.maxPerHour) {
    return fail(res, 429, "hourly_limit", "Too many codes requested. Please try again later.");
  }

  const code = newCode();
  let delivery;
  try {
    delivery = await deliverOtp({ phone, code, channel, language: lang(req.body?.language), email: targetEmail });
  } catch (err) {
    return fail(res, err.status || 502, "delivery_failed", err.message);
  }
  // Older unused codes for this number stop working once a new one is sent.
  await query("UPDATE phone_otps SET consumed_at = NOW() WHERE phone_e164 = ? AND consumed_at IS NULL", [phone]);
  await query(
    `INSERT INTO phone_otps (phone_e164, code_hash, channel, expires_at, request_ip, target_email)
     VALUES (?, ?, ?, NOW() + (? || ' minutes')::interval, ?, ?)`,
    [phone, hashCode(phone, code), channel, String(OTP.validMinutes), clientIp(req), targetEmail]
  );

  const [existing] = await query("SELECT id FROM users WHERE phone_e164 = ? LIMIT 1", [phone]);
  return res.json({
    ok: true,
    phone,
    phoneMasked: maskPhone(phone),
    sentTo: channel === "email" ? maskEmail(targetEmail) : maskPhone(phone),
    channel,
    expiresInMinutes: OTP.validMinutes,
    accountExists: Boolean(existing[0]),
    ...(delivery.devCode ? { devCode: delivery.devCode } : {})
  });
};

exports.verifyOtp = async (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  const code = String(req.body?.code || "").replace(/\D/g, "");
  if (!phone || code.length !== 6) return fail(res, 400, "invalid_input", "Enter the 6-digit code.");

  const [rows] = await query(
    `SELECT * FROM phone_otps
     WHERE phone_e164 = ? AND consumed_at IS NULL AND expires_at > NOW()
     ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  const otp = rows[0];
  if (!otp) return fail(res, 400, "expired", "This code has expired. Please request a new one.");

  const ok = crypto.timingSafeEqual(Buffer.from(otp.code_hash), Buffer.from(hashCode(phone, code)));
  if (!ok) {
    const attempts = otp.attempts + 1;
    await query("UPDATE phone_otps SET attempts = ? WHERE id = ?", [attempts, otp.id]);
    const left = OTP.maxAttempts - attempts;
    if (left <= 0) {
      await query("UPDATE phone_otps SET consumed_at = NOW() WHERE id = ?", [otp.id]);
      await query(
        `INSERT INTO phone_otp_locks (phone_e164, locked_until)
         VALUES (?, NOW() + (? || ' minutes')::interval)
         ON CONFLICT (phone_e164) DO UPDATE SET locked_until = EXCLUDED.locked_until`,
        [phone, String(OTP.lockMinutes)]
      );
      return fail(res, 429, "locked", "Too many wrong codes. Please wait 15 minutes.", { triesLeft: 0 });
    }
    return fail(res, 400, "wrong_code", "That code didn't match.", { triesLeft: left });
  }

  await query("UPDATE phone_otps SET consumed_at = NOW() WHERE id = ?", [otp.id]);
  const [users] = await query("SELECT * FROM users WHERE phone_e164 = ? LIMIT 1", [phone]);
  if (users[0]) {
    if (users[0].is_active === false) return fail(res, 403, "inactive", "This account is deactivated.");
    // A code received on the phone itself proves the number (accounts created via email code get it here).
    const phoneProof = otp.channel !== "email" && !users[0].phone_verified_at;
    await query(
      `UPDATE users SET last_login_at = NOW()${phoneProof ? ", phone_verified_at = NOW()" : ""}${otp.channel === "email" && !users[0].email_verified_at ? ", email_verified_at = NOW()" : ""} WHERE id = ?`,
      [users[0].id]
    );
    const session = await tokenFor(users[0]);
    return res.json({ status: "login", ...session });
  }
  const via = otp.channel === "email" ? "email" : "phone";
  const registrationToken = jwt.sign(
    { purpose: "p1_register", phone, via, ...(via === "email" ? { email: otp.target_email } : {}) },
    secret(),
    { expiresIn: "30m" }
  );
  return res.json({ status: "register", phone, via, ...(via === "email" ? { email: otp.target_email } : {}), registrationToken });
};

// ---------- registration (steps 1–4 in one call, step 5 via role endpoints) ----------

function readRoles(value) {
  const list = Array.isArray(value) ? value : [value];
  return [...new Set(list.map((r) => String(r || "").trim()).filter((r) => P1_ROLES.includes(r)))];
}

function readSource(body) {
  const src = body?.source && typeof body.source === "object" ? body.source : {};
  const out = { channel: src.channel === "telegram" ? "telegram" : "website" };
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "ref", "landing", "referrer"]) {
    if (src[k]) out[k] = String(src[k]).slice(0, 300);
  }
  return out;
}

async function logConsents(userId, consents, language, req, sourceChannel = "web") {
  for (const type of CONSENT_TYPES) {
    if (!(type in consents)) continue;
    await query(
      `INSERT INTO consent_log (user_id, consent_type, granted, text_version, language, source_channel, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        type,
        Boolean(consents[type]),
        CONSENT_TEXT_VERSION,
        language,
        sourceChannel,
        clientIp(req),
        String(req.get("user-agent") || "").slice(0, 300)
      ]
    );
  }
}

exports.register = async (req, res) => {
  let reg;
  try {
    reg = jwt.verify(String(req.body?.registrationToken || ""), secret());
  } catch {
    return fail(res, 401, "registration_expired", "Please verify your phone number again.");
  }
  if (reg.purpose !== "p1_register" || !reg.phone) return fail(res, 401, "registration_expired", "Invalid token.");

  const phone = reg.phone;
  const language = lang(req.body?.language);
  const roles = readRoles(req.body?.roles);
  const fullName = String(req.body?.fullName || "").trim().replace(/\s+/g, " ");
  const email = reg.via === "email" && reg.email ? String(reg.email).toLowerCase() : String(req.body?.email || "").trim().toLowerCase();
  const consents = req.body?.consents && typeof req.body.consents === "object" ? req.body.consents : {};
  const password = String(req.body?.password || "");

  const errors = {};
  if (password && password.length < 8) errors.password = "password_short";
  if (!roles.length) errors.roles = "pick_role";
  if (fullName.length < 2 || fullName.length > 80) errors.fullName = "name_length";
  const emailRequired = roles.some((r) => EMAIL_REQUIRED_ROLES.includes(r)) || !isEthiopianNumber(phone);
  if (email && !EMAIL_RE.test(email)) errors.email = "email_format";
  else if (!email && emailRequired) errors.email = "email_required";
  if (consents.terms !== true) errors.terms = "terms_required";
  if (Object.keys(errors).length) return fail(res, 422, "validation", "Please check the highlighted fields.", { errors });

  const [dupPhone] = await query("SELECT id FROM users WHERE phone_e164 = ? LIMIT 1", [phone]);
  if (dupPhone[0]) return fail(res, 409, "phone_exists", "This number already has an account. Please log in.");
  if (email) {
    const [dupEmail] = await query("SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1", [email]);
    if (dupEmail[0]) return fail(res, 409, "email_exists", "This email is already used by another account.", { errors: { email: "email_exists" } });
  }

  const [first, ...rest] = fullName.split(" ");
  const [created] = await query(
    `INSERT INTO users (email, password_hash, role, first_name, last_name, phone, phone_e164, phone_verified_at,
                        email_verified_at, full_name, language, signup_source, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ${reg.via === "email" ? "NULL" : "NOW()"}, ${reg.via === "email" ? "NOW()" : "NULL"}, ?, ?, ?::jsonb, NOW())
     RETURNING *`,
    [
      email || null,
      password ? await bcrypt.hash(password, 10) : null,
      LEGACY_ROLE_FOR[roles[0]],
      first.slice(0, 100),
      rest.join(" ").slice(0, 100) || "",
      phone,
      phone,
      fullName,
      language,
      JSON.stringify(readSource(req.body))
    ]
  );
  const user = created[0];
  for (const role of roles) {
    await query("INSERT INTO user_role_memberships (user_id, role) VALUES (?, ?) ON CONFLICT DO NOTHING", [user.id, role]);
  }
  await logConsents(user.id, consents, language, req, readSource(req.body).channel === "telegram" ? "telegram" : "web");

  const session = await tokenFor(user);
  return res.status(201).json({ status: "registered", ...session });
};

// ---------- account (requires auth) ----------

async function currentConsents(userId) {
  const [rows] = await query(
    `SELECT DISTINCT ON (consent_type) consent_type, granted, text_version, created_at
     FROM consent_log WHERE user_id = ? ORDER BY consent_type, created_at DESC`,
    [userId]
  );
  const out = {};
  for (const r of rows) out[r.consent_type] = { granted: r.granted, version: r.text_version, at: r.created_at };
  return out;
}

const ROLE_REQUIRED_FIELDS = {
  seeker: [],
  owner: ["intent", "propertyType", "area", "relationship"],
  agent: ["agencyName", "licenseNumber", "officeAddress", "areasServed", "listingVolume"],
  developer: ["companyName", "contactPerson", "projects", "salesPhone", "salesEmail"],
  service_provider: ["category", "companyName", "contactPerson", "areasServed"]
};

function roleProfileComplete(role, profile) {
  return (ROLE_REQUIRED_FIELDS[role] || []).every((k) => {
    const v = profile?.[k];
    return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== "";
  });
}

function completion(user, roles, searchProfiles, consents) {
  const checks = [
    Boolean(user.phone_verified_at),
    Boolean(user.full_name),
    Boolean(user.email),
    Boolean(consents.terms?.granted),
    CONSENT_TYPES.filter((t) => t.startsWith("channel_")).some((t) => consents[t]?.granted)
  ];
  for (const r of roles) {
    if (r.role === "seeker") {
      checks.push(searchProfiles.length > 0);
      const extra = searchProfiles[0]?.extra || {};
      checks.push(["householdSize", "pets", "parking", "purpose", "location", "employerType", "financing"].filter((k) => extra[k] != null).length >= 4);
    } else {
      checks.push(Boolean(r.completed_at));
    }
  }
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

function publicUser(u) {
  return {
    id: u.id,
    fullName: u.full_name,
    email: u.email,
    emailVerified: Boolean(u.email_verified_at),
    hasPassword: Boolean(u.password_hash),
    phone: u.phone_e164,
    language: u.language || "en",
    createdAt: u.created_at
  };
}

async function loadSearchProfiles(userId) {
  const [rows] = await query("SELECT * FROM search_profiles WHERE user_id = ? ORDER BY created_at", [userId]);
  return rows;
}

exports.me = async (req, res) => {
  const [rows] = await query("SELECT * FROM users WHERE id = ? LIMIT 1", [req.user.id]);
  const user = rows[0];
  if (!user) return fail(res, 404, "not_found", "Account not found.");
  const [roles, searchProfiles, consents] = await Promise.all([
    rolesOf(user.id),
    loadSearchProfiles(user.id),
    currentConsents(user.id)
  ]);
  res.json({
    user: publicUser(user),
    roles,
    searchProfiles,
    consents,
    consentVersion: CONSENT_TEXT_VERSION,
    completion: completion(user, roles, searchProfiles, consents)
  });
};

exports.updateMe = async (req, res) => {
  const updates = [];
  const params = [];
  const errors = {};
  if (req.body?.fullName !== undefined) {
    const name = String(req.body.fullName).trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 80) errors.fullName = "name_length";
    else {
      updates.push("full_name = ?", "first_name = ?", "last_name = ?");
      const [f, ...r] = name.split(" ");
      params.push(name, f.slice(0, 100), r.join(" ").slice(0, 100) || "");
    }
  }
  if (req.body?.email !== undefined) {
    const email = String(req.body.email).trim().toLowerCase();
    if (email && !EMAIL_RE.test(email)) errors.email = "email_format";
    else {
      if (email) {
        const [dup] = await query("SELECT id FROM users WHERE LOWER(email) = ? AND id <> ? LIMIT 1", [email, req.user.id]);
        if (dup[0]) errors.email = "email_exists";
      }
      if (!errors.email) {
        updates.push("email = ?", "email_verified_at = NULL");
        params.push(email || null);
      }
    }
  }
  if (req.body?.language !== undefined) {
    updates.push("language = ?");
    params.push(lang(req.body.language));
  }
  if (Object.keys(errors).length) return fail(res, 422, "validation", "Please check the highlighted fields.", { errors });
  if (updates.length) {
    params.push(req.user.id);
    await query(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`, params);
  }
  return exports.me(req, res);
};

exports.upsertRole = async (req, res) => {
  const role = String(req.params.role || "");
  if (!P1_ROLES.includes(role)) return fail(res, 400, "invalid_role", "Unknown role.");
  const profile = req.body?.profile && typeof req.body.profile === "object" ? req.body.profile : {};
  const clean = JSON.parse(JSON.stringify(profile, (k, v) => (typeof v === "string" ? v.slice(0, 500) : v)));
  const complete = roleProfileComplete(role, clean);
  await query(
    `INSERT INTO user_role_memberships (user_id, role, profile, completed_at, updated_at)
     VALUES (?, ?, ?::jsonb, ${complete ? "NOW()" : "NULL"}, NOW())
     ON CONFLICT (user_id, role) DO UPDATE
       SET profile = EXCLUDED.profile,
           completed_at = CASE WHEN ? THEN COALESCE(user_role_memberships.completed_at, NOW()) ELSE NULL END,
           updated_at = NOW()`,
    [req.user.id, role, JSON.stringify(clean), complete]
  );
  return exports.me(req, res);
};

exports.setConsent = async (req, res) => {
  const type = String(req.body?.type || "");
  if (!CONSENT_TYPES.includes(type)) return fail(res, 400, "invalid_consent", "Unknown consent type.");
  if (type === "terms" && req.body?.granted !== true) {
    return fail(res, 400, "terms_required", "To withdraw from the Terms, delete your account.");
  }
  const [rows] = await query("SELECT language FROM users WHERE id = ?", [req.user.id]);
  await logConsents(req.user.id, { [type]: Boolean(req.body?.granted) }, rows[0]?.language || "en", req);
  return exports.me(req, res);
};

// ---------- search profiles ----------

function num(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function validateSearchProfile(body) {
  const errors = {};
  const mode = body.mode === "buy" ? "buy" : body.mode === "rent" ? "rent" : null;
  if (!mode) errors.mode = "required";
  const propertyTypes = (Array.isArray(body.propertyTypes) ? body.propertyTypes : []).filter((t) => PROPERTY_TYPES.includes(t));
  if (!propertyTypes.length) errors.propertyTypes = "pick_one";
  const areas = (Array.isArray(body.areas) ? body.areas : []).map((a) => String(a).trim().slice(0, 80)).filter(Boolean).slice(0, 30);
  if (!areas.length) errors.areas = "pick_one";
  const bMin = num(body.bedroomsMin);
  const bMax = num(body.bedroomsMax);
  if (bMin === null || Number.isNaN(bMin) || bMin < 0 || bMin > 10) errors.bedroomsMin = "range_0_10";
  if (bMax === null || Number.isNaN(bMax) || bMax < 0 || bMax > 10) errors.bedroomsMax = "range_0_10";
  if (!errors.bedroomsMin && !errors.bedroomsMax && bMax < bMin) errors.bedroomsMax = "max_lt_min";
  const pMin = num(body.budgetMin);
  const pMax = num(body.budgetMax);
  if (pMin === null || Number.isNaN(pMin) || pMin < 0) errors.budgetMin = "number";
  if (pMax === null || Number.isNaN(pMax) || pMax <= 0) errors.budgetMax = "number";
  if (!errors.budgetMin && !errors.budgetMax && pMax < pMin) errors.budgetMax = "max_lt_min";
  const currency = body.currency === "USD" ? "USD" : "ETB";
  const timing = TIMINGS.includes(body.timing) ? body.timing : null;
  if (!timing) errors.timing = "required";
  const furnishing = FURNISHING.includes(body.furnishing) ? body.furnishing : null;
  if (!furnishing) errors.furnishing = "required";
  const extra = body.extra && typeof body.extra === "object" ? body.extra : {};
  return {
    errors,
    value: { name: String(body.name || "").slice(0, 80) || null, mode, propertyTypes, areas, bMin, bMax, pMin, pMax, currency, timing, furnishing, extra }
  };
}

exports.listSearchProfiles = async (req, res) => {
  res.json({ searchProfiles: await loadSearchProfiles(req.user.id), max: MAX_SEARCH_PROFILES });
};

exports.createSearchProfile = async (req, res) => {
  const [count] = await query("SELECT COUNT(*)::int AS n FROM search_profiles WHERE user_id = ?", [req.user.id]);
  if ((count[0]?.n || 0) >= MAX_SEARCH_PROFILES) {
    return fail(res, 409, "limit", `You can save up to ${MAX_SEARCH_PROFILES} search profiles.`);
  }
  const { errors, value: v } = validateSearchProfile(req.body || {});
  if (Object.keys(errors).length) return fail(res, 422, "validation", "Please check the highlighted fields.", { errors });
  await query(
    `INSERT INTO search_profiles (user_id, name, mode, property_types, areas, bedrooms_min, bedrooms_max,
       budget_min, budget_max, currency, timing, furnishing, extra)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)`,
    [req.user.id, v.name, v.mode, v.propertyTypes, v.areas, v.bMin, v.bMax, v.pMin, v.pMax, v.currency, v.timing, v.furnishing, JSON.stringify(v.extra)]
  );
  return exports.me(req, res);
};

exports.updateSearchProfile = async (req, res) => {
  const id = Number(req.params.id);
  const [own] = await query("SELECT * FROM search_profiles WHERE id = ? AND user_id = ?", [id, req.user.id]);
  if (!own[0]) return fail(res, 404, "not_found", "Search profile not found.");
  // Optional-questions update (asked over the next days) can send only `extra`.
  if (req.body && Object.keys(req.body).length === 1 && req.body.extra) {
    const extra = { ...(own[0].extra || {}), ...req.body.extra };
    await query("UPDATE search_profiles SET extra = ?::jsonb, updated_at = NOW(), last_active_at = NOW() WHERE id = ?", [
      JSON.stringify(extra),
      id
    ]);
    return exports.me(req, res);
  }
  if (req.body && Object.keys(req.body).length === 1 && typeof req.body.isPaused === "boolean") {
    await query("UPDATE search_profiles SET is_paused = ?, updated_at = NOW() WHERE id = ?", [req.body.isPaused, id]);
    return exports.me(req, res);
  }
  const { errors, value: v } = validateSearchProfile({ ...req.body, extra: { ...(own[0].extra || {}), ...(req.body?.extra || {}) } });
  if (Object.keys(errors).length) return fail(res, 422, "validation", "Please check the highlighted fields.", { errors });
  await query(
    `UPDATE search_profiles SET name = ?, mode = ?, property_types = ?, areas = ?, bedrooms_min = ?, bedrooms_max = ?,
       budget_min = ?, budget_max = ?, currency = ?, timing = ?, furnishing = ?, extra = ?::jsonb,
       updated_at = NOW(), last_active_at = NOW()
     WHERE id = ?`,
    [v.name, v.mode, v.propertyTypes, v.areas, v.bMin, v.bMax, v.pMin, v.pMax, v.currency, v.timing, v.furnishing, JSON.stringify(v.extra), id]
  );
  return exports.me(req, res);
};

exports.deleteSearchProfile = async (req, res) => {
  await query("DELETE FROM search_profiles WHERE id = ? AND user_id = ?", [Number(req.params.id), req.user.id]);
  return exports.me(req, res);
};

// exported for tests
exports._internal = { validateSearchProfile, roleProfileComplete, completion, readRoles };

// ---------- staff: alert requests (who wants matching listings, how, for what) ----------
exports.adminAlertRequests = async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000);
  const [rows] = await query(
    `WITH latest AS (
       SELECT DISTINCT ON (user_id, consent_type) user_id, consent_type, granted
       FROM consent_log ORDER BY user_id, consent_type, created_at DESC
     )
     SELECT u.id, u.full_name, u.phone_e164, u.email, u.language, u.created_at, u.signup_source,
            COALESCE((SELECT array_agg(m.role ORDER BY m.created_at) FROM user_role_memberships m WHERE m.user_id = u.id), '{}') AS roles,
            COALESCE((SELECT array_agg(REPLACE(l.consent_type, 'channel_', '')) FROM latest l
                      WHERE l.user_id = u.id AND l.granted AND l.consent_type LIKE 'channel\\_%'), '{}') AS channels,
            COALESCE((SELECT l.granted FROM latest l WHERE l.user_id = u.id AND l.consent_type = 'marketing'), FALSE) AS marketing,
            (SELECT COUNT(*)::int FROM alert_deliveries d WHERE d.user_id = u.id) AS alerts_sent,
            (SELECT MAX(d.sent_at) FROM alert_deliveries d WHERE d.user_id = u.id) AS last_alert_at,
            COALESCE((SELECT json_agg(json_build_object(
                'mode', s.mode, 'types', s.property_types, 'areas', s.areas,
                'bedroomsMin', s.bedrooms_min, 'bedroomsMax', s.bedrooms_max,
                'budgetMin', s.budget_min, 'budgetMax', s.budget_max, 'currency', s.currency,
                'timing', s.timing, 'furnishing', s.furnishing, 'paused', s.is_paused, 'updatedAt', s.updated_at)
                ORDER BY s.updated_at DESC)
              FROM search_profiles s WHERE s.user_id = u.id), '[]'::json) AS searches
     FROM users u
     WHERE (u.phone_verified_at IS NOT NULL OR u.email_verified_at IS NOT NULL)
       AND COALESCE(u.is_active, TRUE)
     ORDER BY u.created_at DESC
     LIMIT ?`,
    [limit]
  );
  const withChannel = rows.filter((r) => (r.channels || []).length);
  res.json({
    totals: {
      registered: rows.length,
      withAlertChannel: withChannel.length,
      withSearch: rows.filter((r) => (r.searches || []).length).length,
      byChannel: ["telegram", "whatsapp", "sms", "email"].reduce((acc, ch) => {
        acc[ch] = rows.filter((r) => (r.channels || []).includes(ch)).length;
        return acc;
      }, {})
    },
    users: rows
  });
};

// ---------- alerts v1 ----------
exports.adminRunAlerts = async (req, res) => {
  const { runAlerts, alertsEnabled } = require("../utils/alertJob");
  const dryRun = req.body?.dryRun !== false;
  if (!dryRun && !alertsEnabled()) {
    return fail(res, 409, "alerts_disabled", "Alerts are switched off in this environment (ALERTS_ENABLED).");
  }
  const result = await runAlerts({ dryRun, force: !dryRun });
  res.json({ dryRun, ...result });
};

exports.adminAlertPreview = async (req, res) => {
  const { matchesForUser, loadCandidates, buildAlertEmail } = require("../utils/alertJob");
  const userId = Number(req.params.userId);
  const [rows] = await query("SELECT id, full_name, first_name, email FROM users WHERE id = ? LIMIT 1", [userId]);
  if (!rows[0]) return fail(res, 404, "not_found", "User not found.");
  const days = Math.min(Math.max(Number(req.query.days) || 14, 1), 60);
  // Same selection as the next real email: welcome set for searches never emailed, else only new listings.
  const pool = await loadCandidates(null);
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const candidates = pool.filter((p) => p.first_seen && new Date(p.first_seen).getTime() >= since);
  const { profiles, items, welcome } = await matchesForUser(rows[0], candidates, { pool });
  if (req.query.format === "html") {
    const mail = items.length ? buildAlertEmail(rows[0], items, { welcome }) : null;
    res.type("html").send(mail ? mail.html : `<p style="font-family:Arial">No matching listings in the last ${days} days for this user's saved searches.</p>`);
    return;
  }
  res.json({ searches: profiles.length, days, matches: items.map((i) => ({ id: i.property.id, title: i.property.title })) });
};

exports.alertsUnsubscribe = async (req, res) => {
  const { verifyUnsubscribe } = require("../utils/alertJob");
  const userId = Number(req.query.u || req.body?.u);
  const token = String(req.query.t || req.body?.t || "");
  if (!userId || !verifyUnsubscribe(userId, token)) {
    return res.status(400).type("html").send('<p style="font-family:Arial">This link is not valid. Please change your alerts in your Mizan account.</p>');
  }
  await query(
    `INSERT INTO consent_log (user_id, consent_type, granted, text_version, source_channel, ip, user_agent)
     VALUES (?, 'channel_email', FALSE, 'unsubscribe-link', 'email', ?, ?)`,
    [userId, String(req.ip || "").slice(0, 64), String(req.get("user-agent") || "").slice(0, 300)]
  );
  res
    .type("html")
    .send(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div style="font-family:Arial;max-width:480px;margin:48px auto;padding:0 16px;color:#0f172a"><h1 style="font-size:20px">You will not get alert emails anymore.</h1><p>You can switch them on again any time in your <a href="https://mmizan.com/account">Mizan account</a>.</p></div>'
    );
};

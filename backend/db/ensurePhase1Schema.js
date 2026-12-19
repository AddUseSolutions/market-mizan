/**
 * Phase 1 (registration, profiles, consents) — PostgreSQL only.
 * Idempotent: safe to run on every API start.
 */
const { query, dialect } = require("./connection");

async function ensurePhase1Schema() {
  if (dialect !== "postgres") return;

  // users: phone-first accounts (email and password become optional)
  await query("ALTER TABLE users ALTER COLUMN email DROP NOT NULL");
  await query("ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name VARCHAR(100)");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name VARCHAR(100)");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(40)");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_e164 VARCHAR(20)");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(80)");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS language VARCHAR(5)");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_source JSONB");
  await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ");
  await query(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_e164 ON users (phone_e164) WHERE phone_e164 IS NOT NULL"
  );

  // One person, several roles (seeker, owner, agent, developer, service_provider)
  await query(`
    CREATE TABLE IF NOT EXISTS user_role_memberships (
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role VARCHAR(30) NOT NULL,
      profile JSONB NOT NULL DEFAULT '{}'::jsonb,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, role)
    )
  `);

  // One-time codes: only a hash is stored
  await query(`
    CREATE TABLE IF NOT EXISTS phone_otps (
      id SERIAL PRIMARY KEY,
      phone_e164 VARCHAR(20) NOT NULL,
      code_hash VARCHAR(128) NOT NULL,
      channel VARCHAR(20) NOT NULL,
      attempts INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      request_ip VARCHAR(64)
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS idx_phone_otps_phone ON phone_otps (phone_e164, created_at DESC)");
  await query(`
    CREATE TABLE IF NOT EXISTS phone_otp_locks (
      phone_e164 VARCHAR(20) PRIMARY KEY,
      locked_until TIMESTAMPTZ NOT NULL
    )
  `);

  // Append-only consent log (current state = latest row per type)
  await query(`
    CREATE TABLE IF NOT EXISTS consent_log (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      consent_type VARCHAR(40) NOT NULL,
      granted BOOLEAN NOT NULL,
      text_version VARCHAR(40) NOT NULL,
      language VARCHAR(5),
      source_channel VARCHAR(20) NOT NULL DEFAULT 'web',
      ip VARCHAR(64),
      user_agent VARCHAR(300),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS idx_consent_log_user ON consent_log (user_id, consent_type, created_at DESC)");

  // Seeker search profiles (max 5 per user, enforced in the API)
  await query(`
    CREATE TABLE IF NOT EXISTS search_profiles (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(80),
      mode VARCHAR(10) NOT NULL,
      property_types TEXT[] NOT NULL DEFAULT '{}',
      areas TEXT[] NOT NULL DEFAULT '{}',
      bedrooms_min SMALLINT,
      bedrooms_max SMALLINT,
      budget_min NUMERIC(15,2),
      budget_max NUMERIC(15,2),
      currency VARCHAR(3) NOT NULL DEFAULT 'ETB',
      timing VARCHAR(20),
      furnishing VARCHAR(20),
      extra JSONB NOT NULL DEFAULT '{}'::jsonb,
      is_paused BOOLEAN NOT NULL DEFAULT FALSE,
      last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS idx_search_profiles_user ON search_profiles (user_id)");

  // Code by email: where the code went (registration then uses this verified email).
  await query("ALTER TABLE phone_otps ADD COLUMN IF NOT EXISTS target_email VARCHAR(254)");

  // Alerts v1: which listing was sent to which saved search (never send the same listing twice).
  await query(`
    CREATE TABLE IF NOT EXISTS alert_deliveries (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      search_profile_id INT NOT NULL REFERENCES search_profiles(id) ON DELETE CASCADE,
      property_id INT NOT NULL,
      channel VARCHAR(20) NOT NULL,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (search_profile_id, property_id)
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS idx_alert_deliveries_user ON alert_deliveries (user_id, sent_at DESC)");
  await query(`
    CREATE TABLE IF NOT EXISTS alert_runs (
      run_date DATE PRIMARY KEY,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at TIMESTAMPTZ,
      summary JSONB
    )
  `);
}

module.exports = { ensurePhase1Schema };

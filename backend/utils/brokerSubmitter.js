const { query } = require("../db/connection");
const { ROLES } = require("../constants/roles");

/**
 * Other addresses a broker's staff use on the public "List your property" form.
 * Format of BROKER_EMAIL_ALIASES: "alias@x.com=broker@y.com,alias2@z.com=broker@y.com".
 * An entry starting with "@" matches a whole domain: "@epmglobal.net=property@epmglobal.com".
 * EPM staff submit from epmethiopia@gmail.com or their own @epmglobal.net / @epmglobal.com address
 * (e.g. Nebil); their broker login is property@epmglobal.com.
 */
const DEFAULT_ALIASES =
  "epmethiopia@gmail.com=property@epmglobal.com,@epmglobal.net=property@epmglobal.com,@epmglobal.com=property@epmglobal.com";

function normEmail(v) {
  return String(v || "").trim().toLowerCase();
}

function parseAliases(raw = process.env.BROKER_EMAIL_ALIASES) {
  const src = raw == null || String(raw).trim() === "" ? DEFAULT_ALIASES : String(raw);
  const map = new Map();
  for (const pair of src.split(",")) {
    const [alias, broker] = pair.split("=").map(normEmail);
    if (alias && broker && alias.includes("@") && broker.includes("@") && !broker.startsWith("@")) map.set(alias, broker);
  }
  return map;
}

function brokerEmailFor(email, aliases = parseAliases()) {
  const e = normEmail(email);
  if (!e) return null;
  if (aliases.has(e)) return aliases.get(e);
  const domain = e.includes("@") ? `@${e.split("@").pop()}` : "";
  return (domain && aliases.get(domain)) || e;
}

/**
 * If a submission's contact email belongs to an agency broker (directly or via alias),
 * return how the listing should be published so it stays under that broker's name.
 */
async function resolveBrokerSubmitter(email) {
  const brokerEmail = brokerEmailFor(email);
  if (!brokerEmail) return null;
  const [rows] = await query(
    `SELECT u.id, u.role, ap.agency_name, ap.short_name
     FROM users u
     LEFT JOIN agency_profiles ap ON ap.user_id = u.id
     WHERE LOWER(u.email) = LOWER(?) AND u.is_active = TRUE
     LIMIT 1`,
    [brokerEmail]
  );
  const row = rows[0];
  if (!row || String(row.role) !== ROLES.AGENCY_BROKER) return null;
  const sourceName = String(row.short_name || row.agency_name || "").trim().slice(0, 255);
  if (!sourceName) return null;
  return { ownerId: row.id, sourceName, publisherType: "broker", isPaid: true };
}

module.exports = { parseAliases, brokerEmailFor, resolveBrokerSubmitter, DEFAULT_ALIASES };

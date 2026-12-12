/**
 * Phone helpers for phone-first accounts. Default country: Ethiopia (+251).
 */

/** Returns E.164 (e.g. +251911234567) or null when the number is not plausible. */
function normalizePhone(raw, defaultCountryCode = "251") {
  let s = String(raw || "").trim();
  if (!s) return null;
  s = s.replace(/[\s().-]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  if (!s.startsWith("+")) {
    // Local Ethiopian forms: 0911…, 911…, 0711…
    const digits = s.replace(/\D/g, "");
    if (defaultCountryCode === "251") {
      if (/^0[79]\d{8}$/.test(digits)) s = `+251${digits.slice(1)}`;
      else if (/^[79]\d{8}$/.test(digits)) s = `+251${digits}`;
      else if (/^251[79]\d{8}$/.test(digits)) s = `+${digits}`;
      else return null;
    } else {
      s = `+${defaultCountryCode}${digits.replace(/^0+/, "")}`;
    }
  }
  if (!/^\+[1-9]\d{6,14}$/.test(s)) return null;
  // Ethiopian mobile numbers: +251 9xxxxxxxx (Ethio telecom) or 7xxxxxxxx (Safaricom)
  if (s.startsWith("+251") && !/^\+251[79]\d{8}$/.test(s)) return null;
  return s;
}

function isEthiopianNumber(e164) {
  return /^\+251/.test(String(e164 || ""));
}

/** +251911234567 → +251 91 *** 4567 (for logs and UI) */
function maskPhone(e164) {
  const s = String(e164 || "");
  if (s.length < 8) return "***";
  return `${s.slice(0, 6)} *** ${s.slice(-4)}`;
}

module.exports = { normalizePhone, isEthiopianNumber, maskPhone };

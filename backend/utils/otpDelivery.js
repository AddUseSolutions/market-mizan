/**
 * One-time code delivery. Provider is chosen by OTP_DELIVERY:
 *   disabled (default) – phone verification is switched off (503)
 *   mock               – test systems only: code is returned to the client and logged
 *   live               – SMS via AfroMessage, Telegram via Telegram Gateway API
 *
 * Live providers need credentials (AFROMESSAGE_TOKEN / AFROMESSAGE_SENDER_ID,
 * TELEGRAM_GATEWAY_TOKEN). Without them the channel reports "not configured".
 */
const { maskPhone } = require("./phone");

function deliveryMode() {
  const mode = String(process.env.OTP_DELIVERY || "disabled").trim().toLowerCase();
  return ["mock", "live"].includes(mode) ? mode : "disabled";
}

function channelsAvailable() {
  const mode = deliveryMode();
  if (mode === "mock") return ["sms", "telegram"];
  if (mode !== "live") return [];
  const out = [];
  if (process.env.AFROMESSAGE_TOKEN) out.push("sms");
  if (process.env.TELEGRAM_GATEWAY_TOKEN) out.push("telegram");
  return out;
}

function otpMessage(code, language) {
  return language === "am"
    ? `የMizan ማረጋገጫ ኮድዎ ${code} ነው። ለ10 ደቂቃ ያገለግላል።`
    : `Your Mizan verification code is ${code}. It is valid for 10 minutes.`;
}

async function sendSms(phone, text) {
  const token = process.env.AFROMESSAGE_TOKEN;
  if (!token) throw Object.assign(new Error("SMS not configured"), { status: 503 });
  const params = new URLSearchParams({ to: phone, message: text });
  if (process.env.AFROMESSAGE_SENDER_ID) params.set("from", process.env.AFROMESSAGE_SENDER_ID);
  if (process.env.AFROMESSAGE_SENDER_NAME) params.set("sender", process.env.AFROMESSAGE_SENDER_NAME);
  const res = await fetch(`https://api.afromessage.com/api/send?${params}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.acknowledge !== "success") {
    throw Object.assign(new Error("SMS delivery failed"), { status: 502 });
  }
}

async function sendTelegram(phone, code) {
  const token = process.env.TELEGRAM_GATEWAY_TOKEN;
  if (!token) throw Object.assign(new Error("Telegram not configured"), { status: 503 });
  const res = await fetch("https://gatewayapi.telegram.org/sendVerificationMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ phone_number: phone, code, ttl: 600 })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) {
    throw Object.assign(new Error("Telegram delivery failed"), { status: 502 });
  }
}

/**
 * @returns {Promise<{ mode: string, devCode?: string }>}
 */
async function deliverOtp({ phone, code, channel, language }) {
  const mode = deliveryMode();
  if (mode === "disabled") {
    throw Object.assign(new Error("Phone verification is not enabled yet."), { status: 503 });
  }
  if (mode === "mock") {
    console.log(`[otp:mock] ${channel} code for ${maskPhone(phone)} issued`);
    return { mode, devCode: code };
  }
  if (channel === "telegram") await sendTelegram(phone, code);
  else await sendSms(phone, otpMessage(code, language));
  return { mode };
}

module.exports = { deliverOtp, deliveryMode, channelsAvailable };

/**
 * One-time code delivery. Provider is chosen by OTP_DELIVERY:
 *   disabled (default) – phone verification is switched off (503)
 *   mock               – test systems only: code is returned to the client and logged
 *   live               – SMS via AfroMessage, Telegram via Telegram Gateway API,
 *                        WhatsApp via the WhatsApp Cloud API (Meta)
 *
 * Live providers need credentials (AFROMESSAGE_TOKEN / AFROMESSAGE_SENDER_ID,
 * TELEGRAM_GATEWAY_TOKEN, WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID + WHATSAPP_OTP_TEMPLATE).
 * WhatsApp needs an approved template of category "Authentication" (Meta Business Manager).
 * Without credentials the channel is not offered.
 */
const { maskPhone } = require("./phone");

function deliveryMode() {
  const mode = String(process.env.OTP_DELIVERY || "disabled").trim().toLowerCase();
  return ["mock", "live"].includes(mode) ? mode : "disabled";
}

function channelsAvailable() {
  const mode = deliveryMode();
  if (mode === "mock") return ["sms", "telegram", "whatsapp", "email"];
  if (mode !== "live") return [];
  const out = [];
  if (emailCodesEnabled()) out.push("email");
  if (process.env.AFROMESSAGE_TOKEN) out.push("sms");
  if (process.env.TELEGRAM_GATEWAY_TOKEN) out.push("telegram");
  if (whatsappConfigured()) out.push("whatsapp");
  return out;
}

/** Code by email: for people without an Ethiopian number yet (e.g. arriving staff). Needs SMTP. */
function emailCodesEnabled() {
  return /^(1|true|yes|on)$/i.test(String(process.env.OTP_EMAIL || "").trim()) && Boolean(process.env.SMTP_HOST);
}

function maskEmail(email) {
  const [user, domain] = String(email || "").split("@");
  if (!domain) return "***";
  return `${user.slice(0, 2)}***@${domain}`;
}

async function sendEmailCode(email, code, language) {
  const { sendMail, PUBLIC_MAILBOX } = require("./mail");
  const { followText, followHtml } = require("./social");
  const am = language === "am";
  const subject = am ? `የMizan ኮድዎ ${code}` : `Your Mizan code: ${code}`;
  const text = am
    ? `የMizan ማረጋገጫ ኮድዎ ${code} ነው። ለ10 ደቂቃ ያገለግላል።\n\nይህንን ካልጠየቁ ይህንን ኢሜይል ችላ ይበሉ።`
    : `Your Mizan verification code is ${code}. It is valid for 10 minutes.\n\nIf you did not ask for it, you can ignore this email.`;
  const textWithFollow = `${text}\n\n${followText()}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#0f172a">
<p>${am ? "የMizan ማረጋገጫ ኮድዎ" : "Your Mizan verification code is"}</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:8px 0">${code}</p>
<p style="color:#475569">${am ? "ለ10 ደቂቃ ያገለግላል። ይህንን ካልጠየቁ ችላ ይበሉ።" : "It is valid for 10 minutes. If you did not ask for it, you can ignore this email."}</p>
<p style="font-size:13px;color:#0f172a">${followHtml()}</p>
<p style="color:#94a3b8;font-size:12px">Mizan · mmizan.com</p></div>`;
  const res = await sendMail({
    to: email,
    from: process.env.MAIL_FROM || `Mizan <${PUBLIC_MAILBOX}>`,
    subject,
    text: textWithFollow,
    html,
    headers: { "Auto-Submitted": "auto-generated", "X-Mizan-Notification": "otp" }
  });
  if (!res.ok) throw Object.assign(new Error("Email delivery failed"), { status: 502 });
}

function whatsappConfigured() {
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_OTP_TEMPLATE);
}

async function sendWhatsApp(phone, code, language) {
  if (!whatsappConfigured()) throw Object.assign(new Error("WhatsApp not configured"), { status: 503 });
  const version = process.env.WHATSAPP_API_VERSION || "v21.0";
  const langCode = language === "am" ? process.env.WHATSAPP_OTP_LANG_AM || "am" : process.env.WHATSAPP_OTP_LANG_EN || "en";
  const res = await fetch(`https://graph.facebook.com/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: String(phone).replace(/\D/g, ""),
      type: "template",
      template: {
        name: process.env.WHATSAPP_OTP_TEMPLATE,
        language: { code: langCode },
        components: [
          { type: "body", parameters: [{ type: "text", text: code }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] }
        ]
      }
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(body.messages)) {
    throw Object.assign(new Error("WhatsApp delivery failed"), { status: 502 });
  }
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
async function deliverOtp({ phone, code, channel, language, email }) {
  const mode = deliveryMode();
  if (mode === "disabled") {
    throw Object.assign(new Error("Phone verification is not enabled yet."), { status: 503 });
  }
  if (mode === "mock") {
    console.log(`[otp:mock] ${channel} code for ${channel === "email" ? maskEmail(email) : maskPhone(phone)} issued`);
    return { mode, devCode: code };
  }
  if (channel === "email") await sendEmailCode(email, code, language);
  else if (channel === "telegram") await sendTelegram(phone, code);
  else if (channel === "whatsapp") await sendWhatsApp(phone, code, language);
  else await sendSms(phone, otpMessage(code, language));
  return { mode };
}

module.exports = { deliverOtp, deliveryMode, channelsAvailable, maskEmail };

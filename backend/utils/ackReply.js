// Acknowledgement ("we received your message") auto-reply for mails sent to the public inbox.
// Sent at most once per sender per ACK_REPLY_COOLDOWN_DAYS, never for spam / discarded mail.
// Loop safety: inbound auto-replies, bounces and our own mail are filtered before this runs
// (see mailLoopGuard), and the reply itself carries Auto-Submitted: auto-replied.

const { INSTAGRAM_URL } = require("./social");
const LINKEDIN_URL =
  "https://www.linkedin.com/posts/mmizan_addisababa-ethiopiarealestate-proptech-activity-7524680515157704705-Jqfl";

function ackReplyEnabled(env = process.env) {
  return !/^(0|false|no|off)$/i.test(String(env.INQUIRY_ACK_REPLY || "").trim());
}

function cooldownDays(env = process.env) {
  const n = Number(env.ACK_REPLY_COOLDOWN_DAYS);
  return Number.isFinite(n) && n >= 0 ? n : 7;
}

function shouldSendAck(row, { recentlyAcked = false, env = process.env } = {}) {
  if (!ackReplyEnabled(env)) return false;
  if (!row || row.source !== "inbox") return false;
  const email = String(row.from_email || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return false;
  if (row.category === "spam" || row.recommendation === "discard") return false;
  if (recentlyAcked) return false;
  return true;
}

function buildAckReply(row = {}) {
  const subject = String(row.subject || "").trim();
  const text = [
    "Dear Customer,",
    "",
    "Thank you for reaching out to us. We are currently experiencing a high volume of requests and aim to respond to all inquiries within 24–48 business hours.",
    "",
    "To ensure we can assist you as efficiently as possible, please provide the following details if you haven't already:",
    "",
    "- The reference number or ID of the specific listing you are inquiring about;",
    "- A detailed description of your question or specific requirements.",
    "",
    "Once we have this information, a member of our team will review your request and get back to you promptly.",
    "",
    "Thank you for your patience and for choosing Mizan.",
    "",
    "Best regards,",
    "Mizan",
    "",
    `Like and follow: ${LINKEDIN_URL}`,
    `Instagram: ${INSTAGRAM_URL}`
  ].join("\n");

  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">
<p>Dear Customer,</p>
<p>Thank you for reaching out to us. We are currently experiencing a high volume of requests and aim to respond to all inquiries within 24–48 business hours.</p>
<p>To ensure we can assist you as efficiently as possible, please provide the following details if you haven't already:</p>
<ul>
<li>The reference number or ID of the specific listing you are inquiring about;</li>
<li>A detailed description of your question or specific requirements.</li>
</ul>
<p>Once we have this information, a member of our team will review your request and get back to you promptly.</p>
<p>Thank you for your patience and for choosing Mizan.</p>
<p>Best regards,<br>Mizan</p>
<p>Like and follow: <a href="${esc(LINKEDIN_URL)}">Mizan on LinkedIn</a> · <a href="${esc(INSTAGRAM_URL)}">Instagram</a></p>
</div>`;

  return {
    subject: subject ? `Re: ${subject.replace(/^(re:\s*)+/i, "")}`.slice(0, 250) : "We received your message — Mizan",
    text,
    html
  };
}

module.exports = { ackReplyEnabled, cooldownDays, shouldSendAck, buildAckReply, LINKEDIN_URL };

const { PUBLIC_MAILBOX } = require("./mail");

const NOTIFICATION_HEADER = "x-mizan-notification";
const OWN_SUBJECT = /^(re:\s*)*anfrage\s+\d+\/100\b/i;
const SYSTEM_SENDER = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i;

function addressOf(value) {
  const m = String(value || "").match(/<([^>]+)>/);
  return String(m ? m[1] : value || "").trim().toLowerCase();
}

/** Every address this app sends from or delivers to. */
function ownAddresses(env = process.env) {
  return new Set(
    [PUBLIC_MAILBOX, env.MAIL_INBOX, env.SMTP_USER, env.IMAP_USER, addressOf(env.MAIL_FROM)]
      .map(addressOf)
      .filter((a) => a.includes("@"))
  );
}

function header(headers, name) {
  if (!headers) return "";
  const v = typeof headers.get === "function" ? headers.get(name) : headers[name];
  if (v == null) return "";
  if (typeof v === "object" && v.value != null) return String(v.value);
  return String(v);
}

/**
 * True for mail the inbox poller must not treat as a customer inquiry:
 * our own notifications, anything sent from our own mailboxes, auto-replies and bounces.
 * Without this the poller reads its own alert mails and sends a new alert for each one (mail loop).
 */
function shouldSkipInboundMail({ fromEmail, subject, headers }, env = process.env) {
  const from = addressOf(fromEmail);
  if (from && ownAddresses(env).has(from)) return "own_mailbox";
  if (from && SYSTEM_SENDER.test(from)) return "system_sender";
  if (header(headers, NOTIFICATION_HEADER)) return "own_notification";
  const auto = header(headers, "auto-submitted").toLowerCase();
  if (auto && auto !== "no") return "auto_submitted";
  const precedence = header(headers, "precedence").toLowerCase();
  if (/^(bulk|junk|list|auto_reply)$/.test(precedence)) return "bulk";
  if (OWN_SUBJECT.test(String(subject || ""))) return "own_subject";
  return null;
}

module.exports = { shouldSkipInboundMail, ownAddresses, addressOf, NOTIFICATION_HEADER };

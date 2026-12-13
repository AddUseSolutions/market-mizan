const { resolvePublicFrontendUrl } = require("./userInvites");

function escapeHtml(v) {
  return String(v || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function buildPasswordResetEmail({ firstName, resetUrl, expiresMinutes = 60 }) {
  const siteUrl = resolvePublicFrontendUrl();
  const greeting = firstName ? `Hello ${firstName}` : "Hello";
  const subject = "Reset your Market Mizan password";
  const text = [
    `${greeting},`,
    "",
    "Someone asked to reset the password of your Market Mizan account.",
    `Choose a new password here (link valid ${expiresMinutes} minutes, works once):`,
    resetUrl,
    "",
    "If this wasn't you, ignore this email. Your password stays the same.",
    "",
    "— Market Mizan Team",
    siteUrl
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f6f8;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px rgba(15,23,42,0.08);">
        <tr><td style="background:#0f172a;padding:24px 32px;color:#ffffff;font-size:18px;font-weight:bold;">Market Mizan</td></tr>
        <tr><td style="padding:32px;">
          <p style="margin:0 0 12px;font-size:16px;">${escapeHtml(greeting)},</p>
          <p style="margin:0 0 20px;font-size:15px;line-height:1.6;">Someone asked to reset the password of your Market Mizan account. Click the button to choose a new one. The link is valid for ${expiresMinutes} minutes and works once.</p>
          <p style="margin:0 0 24px;"><a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px;">Choose a new password</a></p>
          <p style="margin:0 0 8px;font-size:13px;color:#64748b;">Or open this link:<br><a href="${escapeHtml(resetUrl)}" style="color:#2563eb;word-break:break-all;">${escapeHtml(resetUrl)}</a></p>
          <p style="margin:20px 0 0;font-size:13px;color:#64748b;">If this wasn't you, ignore this email. Your password stays the same.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { subject, text, html };
}

module.exports = { buildPasswordResetEmail };

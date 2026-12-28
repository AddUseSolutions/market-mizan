/** Mizan social accounts, shown in transactional emails (alerts, codes, auto-replies). */
const INSTAGRAM_URL = process.env.SOCIAL_INSTAGRAM_URL || "https://www.instagram.com/marketmizan/";
const LINKEDIN_URL = process.env.SOCIAL_LINKEDIN_URL || "https://www.linkedin.com/company/mmizan";

function followText() {
  return `Follow Mizan: Instagram ${INSTAGRAM_URL} · LinkedIn ${LINKEDIN_URL}`;
}

function followHtml({ color = "#1d4ed8" } = {}) {
  const a = (href, label) => `<a href="${href}" style="color:${color};text-decoration:none;font-weight:600">${label}</a>`;
  return `Follow Mizan: ${a(INSTAGRAM_URL, "Instagram")} · ${a(LINKEDIN_URL, "LinkedIn")}`;
}

module.exports = { INSTAGRAM_URL, LINKEDIN_URL, followText, followHtml };

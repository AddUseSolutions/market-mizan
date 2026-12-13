const CATEGORIES = [
  "serious_buyer",
  "serious_tenant",
  "listing_owner",
  "partnership",
  "support",
  "spam",
  "other"
];

const SPAM_RE =
  /\b(viagra|crypto|bitcoin|seo\s+service|guest\s+post|backlink|lottery|casino|forex|whatsapp\s+group|million\s+dollars|work\s+from\s+home|unsubscribe)\b/i;
const SERIOUS_RE =
  /\b(rent|rental|buy|sale|sell|viewing|visit|apartment|house|villa|birr|etb|available|tenant|landlord|mm\d{3,})\b/i;

// Mail from these domains is from business partners (EPM etc.): always worth a human look.
const DEFAULT_PARTNER_DOMAINS = "epmglobal.com,epmglobal.net";

function partnerDomains(env = process.env) {
  const raw = env.PARTNER_DOMAINS == null || String(env.PARTNER_DOMAINS).trim() === "" ? DEFAULT_PARTNER_DOMAINS : env.PARTNER_DOMAINS;
  return String(raw)
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

function isPartnerEmail(email, env = process.env) {
  const domain = String(email || "").trim().toLowerCase().split("@")[1] || "";
  if (!domain) return false;
  return partnerDomains(env).some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** Partner mail is at least 80 and goes to a human, whatever the model or rules said. */
function applyPartnerRule(result, fromEmail, env = process.env) {
  if (!isPartnerEmail(fromEmail, env)) return result;
  const score = Math.max(80, clampScore(result.score));
  return {
    ...result,
    category: result.category === "spam" || result.category === "other" ? "partnership" : result.category,
    score,
    recommendation: result.recommendation === "reply" ? "reply" : "review",
    reason: `Known partner domain. ${result.reason || ""}`.trim().slice(0, 400)
  };
}

function clampScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function recommendationFor(score, category) {
  if (category === "spam" || score < 40) return "discard";
  if (score >= 70 && category !== "other") return "reply";
  return "review";
}

function heuristicTriage({ subject = "", body = "" }) {
  const text = `${subject}\n${body}`;
  let score = 45;
  if (SPAM_RE.test(text)) score -= 35;
  if (SERIOUS_RE.test(text)) score += 30;
  if ((text.match(/https?:\/\//gi) || []).length >= 3) score -= 15;
  if (text.trim().length < 12) score -= 20;
  score = clampScore(score);
  let category = "other";
  if (SPAM_RE.test(text)) category = "spam";
  else if (/\b(rent|rental|tenant)\b/i.test(text)) category = "serious_tenant";
  else if (/\b(buy|sale|sell|purchase)\b/i.test(text)) category = "serious_buyer";
  else if (/\b(my listing|landlord|list my)\b/i.test(text)) category = "listing_owner";
  return {
    category,
    score,
    recommendation: recommendationFor(score, category),
    reason: "Rule-based score. The model was not available.",
    suggestedReply: ""
  };
}

function parseTriageJson(text) {
  if (!text) return null;
  let cleaned = String(text).trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) cleaned = fenced[1].trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  const category = CATEGORIES.includes(parsed.category) ? parsed.category : "other";
  const score = clampScore(parsed.score);
  const recommendation = ["discard", "review", "reply"].includes(parsed.recommendation)
    ? parsed.recommendation
    : recommendationFor(score, category);
  return {
    category,
    score,
    recommendation,
    reason: String(parsed.reason || "").slice(0, 400),
    suggestedReply: String(parsed.suggestedReply || parsed.suggested_reply || "").slice(0, 1200)
  };
}

async function classifyInquiry(message, chatCompletion) {
  const fallback = applyPartnerRule(heuristicTriage(message), message.fromEmail);
  if (typeof chatCompletion !== "function") return fallback;
  const raw = await chatCompletion(
    [
      "You sort inbound mail for Market Mizan, a property site in Addis Ababa.",
      "Return ONLY JSON with keys category, score, recommendation, reason, suggestedReply.",
      "category is one of: serious_buyer, serious_tenant, listing_owner, partnership, support, spam, other.",
      "score is 0-100. 100 means a real person asking about a home, a viewing, or their own listing. 0 means spam or junk.",
      "Out-of-office replies, automatic replies and delivery failures are spam with score 0.",
      "Mail from real-estate agencies, brokers or companies about cooperation, listings or data is partnership with score 70-90, recommendation review.",
      "recommendation is discard, review, or reply. Use reply only when score is at least 70 and the person asked something a human can answer.",
      "suggestedReply is a short English reply from Market Mizan. Do not invent prices, viewing times, or availability. If it should not be answered, leave suggestedReply empty.",
      "reason is one sentence."
    ].join(" "),
    JSON.stringify({
      from: message.fromEmail || "",
      name: message.fromName || "",
      subject: message.subject || "",
      body: String(message.body || "").slice(0, 4000)
    }),
    500
  );
  const parsed = parseTriageJson(raw);
  return parsed ? applyPartnerRule(parsed, message.fromEmail) : fallback;
}

module.exports = {
  CATEGORIES,
  isPartnerEmail,
  applyPartnerRule,
  classifyInquiry,
  heuristicTriage,
  parseTriageJson,
  recommendationFor
};

import { CANONICAL_SUBCITIES } from "../utils/areaOptions";

export const ROLES = ["seeker", "owner", "agent", "developer", "service_provider"];
export const EMAIL_REQUIRED_ROLES = ["agent", "developer", "service_provider"];
export const PROPERTY_TYPES = ["apartment", "house_villa", "condominium", "studio", "commercial"];
export const TIMINGS = ["within_1_month", "1_3_months", "3_6_months", "later"];
export const FURNISHING = ["furnished", "semi_furnished", "unfurnished", "any"];
export const SUBCITIES = CANONICAL_SUBCITIES;
export const CHANNELS = ["channel_telegram", "channel_whatsapp", "channel_sms", "channel_email"];
export const LISTING_VOLUMES = ["1-5", "6-20", "21-50", "50+"];
export const AGENT_CHANNELS = ["Jiji", "Ethiopia Property Centre", "Own website", "Telegram", "Facebook", "Other"];
export const AGENT_FOCUS = ["rent", "sale"];
export const AGENT_PROPERTY_TYPES = ["house", "apartment", "office", "shop", "warehouse"];
export const SP_CATEGORIES = ["legal", "valuation", "mortgage", "insurance", "interior", "construction", "moving", "cleaning", "other"];

export const ROLE_ICON = {
  seeker: "🔎",
  owner: "🏠",
  agent: "🤝",
  developer: "🏗️",
  service_provider: "🛠️"
};

/** Map an API validation error code to a translation key. */
export function errorKey(code) {
  return (
    {
      required: "p1_err_required",
      pick_one: "p1_err_pick_one",
      pick_role: "p1_err_pick_one",
      email_required: "p1_err_required",
      email_format: "p1_err_email_format",
      email_exists: "p1_err_email_exists",
      name_length: "p1_err_name_length",
      max_lt_min: "p1_err_max_lt_min",
      range_0_10: "p1_err_required",
      number: "p1_err_required",
      terms_required: "p1_s4_terms_required"
    }[code] || "p1_err_generic"
  );
}

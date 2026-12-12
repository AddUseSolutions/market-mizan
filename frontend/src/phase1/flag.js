/** Phase 1 (registration & profiles) is switched on per build with VITE_PHASE1=true. */
export const PHASE1 = String(import.meta.env.VITE_PHASE1 || "").toLowerCase() === "true";

const UTM_KEY = "mmizan_signup_source";

/** Remember campaign parameters from the first page of the visit (UTM, Telegram start, ref). */
export function captureSignupSource() {
  try {
    if (sessionStorage.getItem(UTM_KEY)) return;
    const params = new URLSearchParams(window.location.search);
    const out = { landing: window.location.pathname, referrer: document.referrer || undefined };
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "ref", "start"]) {
      const v = params.get(k);
      if (v) out[k === "start" ? "ref" : k] = v;
    }
    sessionStorage.setItem(UTM_KEY, JSON.stringify(out));
  } catch {
    /* private mode */
  }
}

export function readSignupSource() {
  try {
    return { channel: "website", ...(JSON.parse(sessionStorage.getItem(UTM_KEY) || "{}") || {}) };
  } catch {
    return { channel: "website" };
  }
}

/**
 * Google Analytics 4 + Search Console helpers.
 * Measurement ID is embedded in index.html; env can override for staging.
 */

const DEFAULT_GA_ID = "G-7NESMN9BJZ";
const gaId =
  (typeof import.meta !== "undefined" && import.meta.env.VITE_GA_MEASUREMENT_ID) || DEFAULT_GA_ID;
const clarityId =
  (typeof import.meta !== "undefined" && String(import.meta.env.VITE_CLARITY_PROJECT_ID || "").trim()) || "";
const siteVerification =
  typeof import.meta !== "undefined" ? import.meta.env.VITE_GOOGLE_SITE_VERIFICATION : "";

/** First route page_view is already sent by gtag('config') in index.html. */
let skippedInitialPageView = false;

function ensureGtag() {
  if (!gaId || typeof window === "undefined") return null;
  if (typeof window.gtag === "function") return window.gtag;

  window.dataLayer = window.dataLayer || [];
  function gtag(...args) {
    window.dataLayer.push(args);
  }
  window.gtag = gtag;

  if (!document.querySelector(`script[src*="googletagmanager.com/gtag/js?id=${gaId}"]`)) {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${gaId}`;
    document.head.appendChild(script);
    gtag("js", new Date());
    gtag("config", gaId);
  }

  return gtag;
}

export function initAnalytics() {
  if (typeof document === "undefined") return;

  if (siteVerification) {
    let el = document.head.querySelector('meta[name="google-site-verification"]');
    if (!el) {
      el = document.createElement("meta");
      el.setAttribute("name", "google-site-verification");
      document.head.appendChild(el);
    }
    el.setAttribute("content", siteVerification);
  }

  ensureGtag();
  initClarity();
}

/** Microsoft Clarity (heatmaps / session replays). Only loads when VITE_CLARITY_PROJECT_ID is set at build. */
function isStaffBrowser() {
  try {
    const u = JSON.parse(localStorage.getItem("mmizan_auth_user") || "null");
    return Boolean(u && /admin/i.test(String(u.role || "")));
  } catch {
    return false;
  }
}

function initClarity() {
  if (!clarityId || typeof window === "undefined" || window.clarity) return;
  if (isStaffBrowser()) return;
  if (!/^[a-z0-9]{6,16}$/i.test(clarityId)) return;
  window.clarity = function clarity() {
    (window.clarity.q = window.clarity.q || []).push(arguments);
  };
  // Calls are queued right away; the script loads once the page has rendered.
  const load = () => {
    if (document.querySelector('script[src*="clarity.ms/tag/"]')) return;
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.clarity.ms/tag/${clarityId}`;
    document.head.appendChild(script);
  };
  const later = () => {
    if ("requestIdleCallback" in window) window.requestIdleCallback(load, { timeout: 2500 });
    else window.setTimeout(load, 1200);
  };
  if (document.readyState === "complete") later();
  else window.addEventListener("load", later, { once: true });
}

/** Call on every client-side route change (SPA). Skips the first load — already counted by config. */
export function trackPageView(path, title) {
  if (!skippedInitialPageView) {
    skippedInitialPageView = true;
    return;
  }
  const gtag = ensureGtag();
  if (!gtag) return;
  gtag("event", "page_view", {
    page_path: path || window.location.pathname + window.location.search,
    page_title: title || document.title,
    page_location: window.location.href
  });
}

export function isAnalyticsEnabled() {
  return Boolean(gaId);
}

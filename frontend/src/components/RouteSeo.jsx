import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import SeoHead from "./SeoHead";
import { trackPageView } from "../utils/analytics";
import { trackPageView as trackFirstPartyPageView } from "../utils/track";

const ROUTE_SEO = {
  "/": {
    title: "Mizan (mmizan.com) — Homes for rent & sale in Addis Ababa",
    description:
      "Mizan (mmizan.com) — compare verified homes for rent and sale in Addis Ababa by neighborhood, price and size."
  },
  "/neighborhoods": {
    title: "Homes on the map — Mizan",
    description: "Open Addis Ababa homes for rent and sale from the map on Mizan (mmizan.com)."
  },
  "/insights": {
    title: "Advisor — Mizan",
    description: "Guides for renting, buying, and living in Addis Ababa on Mizan (mmizan.com).",
    noIndex: true
  },
  "/list-your-property": {
    title: "List your property — Mizan",
    description: "Publish a verified rental or sale listing on Mizan (mmizan.com)."
  },
  "/contact": {
    title: "Contact & find an agent — Mizan",
    description: "Contact Mizan (mmizan.com) or find a trusted agent in Addis Ababa."
  },
  "/premium": {
    title: "Premium listing plans — Mizan",
    description: "Boost a Mizan listing with a paid Premium Plan for more visibility."
  },
  "/login": {
    title: "Sign in — Mizan",
    description: "Sign in to your Mizan account.",
    noIndex: true
  },
  "/dashboard": {
    title: "Dashboard — Mizan",
    noIndex: true
  },
  "/admin": {
    title: "Admin — Mizan",
    noIndex: true
  },
  "/dashboard/city-map": {
    title: "City map — Mizan",
    noIndex: true
  },
  "/analytics": {
    title: "Analytics — Mizan",
    noIndex: true
  },
  "/privacy": {
    title: "Privacy policy — Mizan",
    description: "How Mizan (mmizan.com) handles your data."
  },
  "/terms": {
    title: "Terms of use — Mizan",
    description: "Terms of use for Mizan (mmizan.com)."
  },
  "/legal-notice": {
    title: "Legal notice — Mizan",
    description: "Legal notice / imprint for Mizan."
  },
  "/sitemap": {
    title: "Sitemap — Mizan",
    description: "HTML sitemap of Mizan pages."
  },
  "/compare": {
    title: "Compare properties — Mizan",
    description: "Compare homes side by side on Mizan.",
    noIndex: true
  }
};

/**
 * Sets document title/meta and sends GA4 page_view on route changes.
 * Listing detail pages are handled by PropertyDetailPage SeoHead.
 */
function canonicalPath(pathname) {
  let path = String(pathname || "/") || "/";
  if (path.length > 1) path = path.replace(/\/+$/, "");
  if (ROUTE_SEO[path]) return path;
  const lower = path.toLowerCase();
  if (ROUTE_SEO[lower]) return lower;
  return path;
}

export default function RouteSeo() {
  const location = useLocation();
  const path = canonicalPath(location.pathname);
  const search = location.search || "";
  const fullPath = `${path}${search}`;
  const isPropertyDetail = path.toLowerCase().startsWith("/property/");

  useEffect(() => {
    trackPageView(fullPath, document.title);
    trackFirstPartyPageView(fullPath);
  }, [fullPath]);

  if (isPropertyDetail) return null;

  // Advisor section/article pages set their own SeoHead (keeps advisor content out of the main bundle).
  if (path.startsWith("/insights/")) return null;
  let seo = ROUTE_SEO[path] || ROUTE_SEO["/"] || {};

  if (path === "/" && search.includes("listing_mode=for_rent")) {
    seo = {
      title: "Homes for rent in Addis Ababa — Mizan (mmizan.com)",
      description:
        "Browse verified apartments and houses for rent in Addis Ababa on Mizan (mmizan.com)."
    };
  } else if (path === "/" && search.includes("listing_mode=for_sale")) {
    seo = {
      title: "Homes for sale in Addis Ababa — Mizan (mmizan.com)",
      description:
        "Browse verified apartments and houses for sale in Addis Ababa on Mizan (mmizan.com)."
    };
  }

  return (
    <SeoHead
      title={seo.title}
      description={seo.description}
      path={fullPath === "/" ? "/" : fullPath}
      noIndex={Boolean(seo.noIndex)}
    />
  );
}

import { useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import { track } from "../utils/track";
import { cn } from "../utils/cn";

const env = typeof import.meta !== "undefined" ? import.meta.env || {} : {};
export const INSTAGRAM_URL = env.VITE_INSTAGRAM_URL || "https://www.instagram.com/marketmizan/";
export const LINKEDIN_URL = env.VITE_LINKEDIN_URL || "https://www.linkedin.com/company/mmizan";
const SITE_URL = (env.VITE_PUBLIC_SITE_URL || "https://mmizan.com").replace(/\/$/, "");

const svg = (size, children, extra = {}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false" {...extra}>
    {children}
  </svg>
);

export const IconInstagram = ({ size = 18 }) =>
  svg(
    size,
    <>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.4" cy="6.6" r="1.1" fill="currentColor" stroke="none" />
    </>,
    { fill: "none", stroke: "currentColor", strokeWidth: 1.8 }
  );

export const IconLinkedIn = ({ size = 18 }) =>
  svg(
    size,
    <path
      fill="currentColor"
      d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4v11H3v-11Zm6.5 0h3.8v1.5h.06c.53-.95 1.83-1.95 3.77-1.95 4.03 0 4.77 2.5 4.77 5.75v5.7h-4v-5.05c0-1.2-.02-2.75-1.75-2.75-1.75 0-2.02 1.3-2.02 2.66v5.14h-4v-11Z"
    />
  );

const IconWhatsApp = ({ size = 18 }) =>
  svg(
    size,
    <path
      fill="currentColor"
      d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.6-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1 2.7.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.6-.3Z"
    />
  );

const IconTelegram = ({ size = 18 }) =>
  svg(
    size,
    <path
      fill="currentColor"
      d="M21.4 3.6 2.9 10.8c-1.3.5-1.3 1.2-.2 1.5l4.7 1.5 1.8 5.6c.2.6.1.9.8.9.5 0 .7-.2 1-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8l3.1-14.8c.3-1.3-.5-1.9-1.5-1.4ZM8.7 13.4l9.1-5.7c.4-.3.8-.1.5.2l-7.6 6.9-.3 3.2-1.7-4.6Z"
    />
  );

const IconFacebook = ({ size = 18 }) =>
  svg(
    size,
    <path
      fill="currentColor"
      d="M13.5 21v-7.5h2.5l.4-3h-2.9V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.8 1.4-3.8 3.9v2.3H8v3h2.5V21h3Z"
    />
  );

const IconLink = ({ size = 18 }) =>
  svg(
    size,
    <>
      <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" />
      <path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />
    </>,
    { fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" }
  );

const IconShare = ({ size = 18 }) =>
  svg(
    size,
    <>
      <path d="M12 3v12" />
      <path d="m7.5 7.5 4.5-4.5 4.5 4.5" />
      <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
    </>,
    { fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }
  );

const iconBtn =
  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-white text-brand-deep transition-colors hover:border-primary/50 hover:text-primary";

/** Follow icons (Instagram, LinkedIn). variant "dark" for the footer. */
export function FollowLinks({ className = "", variant = "light", size = 18 }) {
  const { t } = useLanguage();
  const cls =
    variant === "dark"
      ? "flex h-9 w-9 items-center justify-center rounded-full border border-white/25 text-white/80 transition-colors hover:border-primary/50 hover:text-primary"
      : cn(iconBtn, "h-9 w-9");
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer" aria-label={t("footerFollowInstagram")} title="Instagram" className={cls}>
        <IconInstagram size={size} />
      </a>
      <a href={LINKEDIN_URL} target="_blank" rel="noopener noreferrer" aria-label={t("footerFollowLinkedIn")} title="LinkedIn" className={cls}>
        <IconLinkedIn size={size - 2} />
      </a>
    </div>
  );
}

function listingShareUrl(ref, method) {
  const u = new URL(`${SITE_URL}/property/${encodeURIComponent(ref)}`);
  u.searchParams.set("utm_source", method);
  u.searchParams.set("utm_medium", "share");
  u.searchParams.set("utm_campaign", "listing_share");
  return u.toString();
}

/**
 * "Share this home": WhatsApp, Telegram, Facebook, copy link (+ native share sheet on phones).
 * Shares are not leads: the block is excluded from the global lead tracking (data-no-track)
 * and counted as share_click instead.
 */
export function ShareListing({ listingRef, title, propertyId, className = "" }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  if (!listingRef) return null;
  const text = (url) => `${title ? `${title} – ` : ""}${t("shareTextOnMizan")} ${url}`;
  const log = (method) => track("share_click", { label: method, propertyId });

  const items = [
    {
      key: "whatsapp",
      label: "WhatsApp",
      icon: <IconWhatsApp />,
      href: `https://wa.me/?text=${encodeURIComponent(text(listingShareUrl(listingRef, "whatsapp")))}`
    },
    {
      key: "telegram",
      label: "Telegram",
      icon: <IconTelegram />,
      href: `https://t.me/share/url?url=${encodeURIComponent(listingShareUrl(listingRef, "telegram"))}&text=${encodeURIComponent(
        `${title ? `${title} – ` : ""}${t("shareTextOnMizan")}`
      )}`
    },
    {
      key: "facebook",
      label: "Facebook",
      icon: <IconFacebook />,
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(listingShareUrl(listingRef, "facebook"))}`
    }
  ];

  const copy = async () => {
    const url = listingShareUrl(listingRef, "copy");
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt(t("shareCopyLink"), url);
    }
    setCopied(true);
    log("copy");
    setTimeout(() => setCopied(false), 2000);
  };

  const canNative = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const nativeShare = async () => {
    try {
      await navigator.share({ title: title || "Mizan", text: t("shareTextOnMizan"), url: listingShareUrl(listingRef, "native") });
      log("native");
    } catch {
      /* closed */
    }
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)} data-no-track>
      <span className="mr-1 text-sm font-medium text-muted">{t("shareThisHome")}</span>
      {items.map((it) => (
        <a
          key={it.key}
          href={it.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${t("shareThisHome")}: ${it.label}`}
          title={it.label}
          className={iconBtn}
          onClick={() => log(it.key)}
        >
          {it.icon}
        </a>
      ))}
      <button type="button" className={iconBtn} onClick={copy} aria-label={t("shareCopyLink")} title={t("shareCopyLink")}>
        <IconLink />
      </button>
      {canNative ? (
        <button type="button" className={cn(iconBtn, "sm:hidden")} onClick={nativeShare} aria-label={t("shareMore")} title={t("shareMore")}>
          <IconShare />
        </button>
      ) : null}
      {copied ? <span className="text-xs font-medium text-primary" role="status">{t("shareCopied")}</span> : null}
    </div>
  );
}

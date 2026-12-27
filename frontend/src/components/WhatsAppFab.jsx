import { useLocation } from "react-router-dom";
import { useLanguage } from "../context/LanguageContext";
import { useCompare } from "../context/CompareContext";
import { buildWhatsAppUrl } from "../utils/whatsapp";
import { cn } from "../utils/cn";

export default function WhatsAppFab() {
  const { t } = useLanguage();
  const { items } = useCompare();
  const { pathname } = useLocation();
  // On a listing, the message carries the link so we know which home they mean.
  const listingId = (pathname.match(/^\/property\/([^/?#]+)/) || [])[1];
  const listingText = listingId
    ? `Hello Mizan,\n\nI have a question about this property:\nhttps://mmizan.com/property/${listingId}`
    : null;
  const href = buildWhatsAppUrl(listingText || t("whatsappFabMessage")) || "/contact";
  const isWhatsApp = href.startsWith("http");
  const telegramUrl = String(import.meta.env.VITE_TELEGRAM_URL || "").trim();
  const lifted = items.length > 0;
  const bottom = lifted ? "bottom-36 sm:bottom-6" : "bottom-6";

  return (
    <div className={cn("fixed right-6 z-40 flex items-center gap-2", bottom)}>
      {telegramUrl ? (
        <a
          className="flex items-center gap-2 rounded-full bg-[#229ED9] px-4 py-3 text-sm font-semibold text-white shadow-card transition-transform hover:scale-105"
          href={telegramUrl}
          target="_blank"
          rel="noreferrer"
          aria-label="Telegram"
        >
          <span aria-hidden>✈</span>
          <span className="hidden sm:inline">Telegram</span>
        </a>
      ) : null}
      <a
        className={cn(
          "flex items-center gap-2 rounded-full px-4 py-3 text-sm font-semibold text-white shadow-card transition-transform hover:scale-105",
          isWhatsApp ? "btn-whatsapp" : "bg-primary hover:bg-primary-dark"
        )}
        href={href}
        {...(isWhatsApp ? { target: "_blank", rel: "noreferrer" } : {})}
        aria-label={isWhatsApp ? t("contactUsWhatsApp") : t("contactUs")}
      >
        <span aria-hidden>{isWhatsApp ? "💬" : "✉"}</span>
        <span className="hidden sm:inline">{isWhatsApp ? t("whatsappFabLabel") : t("contactFabLabel")}</span>
      </a>
    </div>
  );
}

import { getPriceLines, formatPricePerSqm, hasPlausiblePrice } from "../utils/pricing";
import { getAvailabilityLabel, getListingModeLabel } from "../utils/listingStatus";
import { HmloBadge } from "./HmloBadge";
import { Button } from "./ui";
import { IconArrowRight, IconBuilding } from "./icons/HeroIcons";
import { cn } from "../utils/cn";
import { useDisplayCurrency, CurrencyToggle } from "../context/CurrencyContext";
import { buildPropertyInquiryMessage, buildWhatsAppUrl } from "../utils/whatsapp";
import { formatContactPhoneDisplay, getContactPhoneTelHref } from "../utils/contactInfo";
import { getListingRef } from "../utils/listingRef";
import { FollowLinks, ShareListing } from "./Social";

function PriceWavePattern() {
  return (
    <div className="pointer-events-none absolute bottom-0 right-0 h-20 w-32 overflow-hidden opacity-40" aria-hidden>
      <svg className="h-full w-full" viewBox="0 0 120 80" preserveAspectRatio="none" fill="none">
        <path d="M0 60 C30 40 50 70 80 50 C100 35 110 45 120 30 V80 H0 Z" fill="rgba(37,99,235,0.12)" />
        <path d="M20 70 C45 55 65 75 95 58" stroke="#3b82f6" strokeWidth="1" opacity="0.4" />
        <path d="M40 65 C60 50 80 68 110 52" stroke="#3b82f6" strokeWidth="1" opacity="0.25" />
      </svg>
    </div>
  );
}

function IconTag({ className = "", size = 18 }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 12V4h8l8 8-8 8-8-8z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
      <circle cx="9" cy="9" r="1.5" fill="currentColor" />
    </svg>
  );
}

function IconStatus({ className = "", size = 18 }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" />
      <path d="M8 12l2.5 2.5L16 9" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DetailRow({ icon: Icon, label, children }) {
  return (
    <div className="flex gap-3 border-b border-line px-5 py-4 last:border-0">
      <span className="mt-0.5 shrink-0 text-primary">
        <Icon size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold uppercase tracking-wide text-primary">{label}</div>
        <div className="mt-1 text-sm font-semibold text-heading">{children}</div>
      </div>
    </div>
  );
}

function parseSqmLines(sqm) {
  if (!sqm) return { etb: null, usd: null };
  const parts = sqm.split("\n");
  return { etb: parts[0] || null, usd: parts[1] || null };
}

export default function PropertyPricingSidebar({
  property,
  objectTypeLabel,
  onContact,
  isAdmin = false,
  t,
  className,
}) {
  const { currency } = useDisplayCurrency();
  const lines = getPriceLines(property, { onRequestLabel: t("priceOnRequest") });
  const preferUsd = currency !== "ETB";
  const sqmRaw = formatPricePerSqm(property);
  const sqm = parseSqmLines(sqmRaw);
  const hasPrice = hasPlausiblePrice(property);
  // Direct contact, no account and no form: these taps were the main leads before Phase 1.
  const addressLine = [property?.canonical_area || property?.location_area, property?.location_city].filter(Boolean).join(", ");
  const waHref = buildWhatsAppUrl(buildPropertyInquiryMessage(property, addressLine));

  return (
    <aside
      aria-label="Key figures"
      className={cn("min-w-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-card lg:sticky lg:top-24", className)}
    >
      <div className="relative bg-primary px-5 py-6">
        <PriceWavePattern />
        <div className="relative">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-white/80">
            <span className="h-px w-4 bg-white/40" aria-hidden />
            {t("detailPrice")}
          </div>
          <div className="mt-2 flex items-start justify-between gap-3">
            {lines.onRequest ? (
              <p className="text-lg font-semibold text-white/90">{lines.label}</p>
            ) : (
              <p className="break-words text-xl font-bold leading-tight text-white sm:text-2xl">
                {preferUsd ? lines.usd || lines.etb : lines.etb || lines.usd}
              </p>
            )}
            <CurrencyToggle className="shrink-0 border-white/30 bg-white/10 [&_button]:text-white" />
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2.5 border-b border-line p-5">
        <p className="text-sm text-muted">{t("detailContactHint")}</p>
        <div className="grid grid-cols-2 gap-2.5">
          {waHref ? (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("contactUsWhatsApp")}
              className="btn-whatsapp inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold text-white"
            >
              <span aria-hidden>💬</span>
              {t("detailWhatsApp")}
            </a>
          ) : null}
          <a
            href={getContactPhoneTelHref()}
            aria-label={`${t("detailCall")} ${formatContactPhoneDisplay()}`}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-primary px-3 text-sm font-semibold text-primary hover:bg-primary/5${waHref ? "" : " col-span-2"}`}
          >
            <span aria-hidden>📞</span>
            {t("detailCall")}
          </a>
        </div>
        <Button
          variant="secondary"
          className="w-full"
          onClick={onContact}
        >
          {t("detailOrForm")}
          <IconArrowRight size={18} />
        </Button>
      </div>
      <div className="flex flex-col gap-3 border-b border-line px-5 py-4">
        <ShareListing listingRef={getListingRef(property)} title={property?.title} propertyId={property?.property_id} />
        <div className="flex items-center gap-2">
          <span className="mr-1 text-sm font-medium text-muted">{t("followMizan")}</span>
          <FollowLinks />
        </div>
      </div>

      <div>
        {hasPrice && sqmRaw ? (
          <DetailRow icon={IconTag} label={t("detailPricePerSqm")}>
            <div>{preferUsd ? sqm.usd || sqm.etb : sqm.etb || sqm.usd}</div>
          </DetailRow>
        ) : null}

        {objectTypeLabel ? (
          <DetailRow icon={IconBuilding} label={t("detailObjectType")}>
            {objectTypeLabel}
          </DetailRow>
        ) : null}

        <DetailRow icon={IconStatus} label={t("detailListingMode")}>
          {getListingModeLabel(property, t)}
        </DetailRow>

        <DetailRow icon={IconStatus} label={t("detailAvailability")}>
          {getAvailabilityLabel(property, t)}
        </DetailRow>

        {isAdmin ? (
          <DetailRow icon={IconTag} label={t("detailPriceGuidance")}>
            <HmloBadge score={property.hmlo_score} />
          </DetailRow>
        ) : null}
      </div>

    </aside>
  );
}

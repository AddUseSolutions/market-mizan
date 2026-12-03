import { getPriceLines, formatPricePerSqm, hasPlausiblePrice } from "../utils/pricing";
import { getAvailabilityLabel, getListingModeLabel } from "../utils/listingStatus";
import { HmloBadge } from "./HmloBadge";
import { Button } from "./ui";
import { IconArrowRight, IconBuilding } from "./icons/HeroIcons";
import { cn } from "../utils/cn";
import { useDisplayCurrency, CurrencyToggle } from "../context/CurrencyContext";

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

      <div className="border-t border-line p-5">
        <Button
          variant="primary-gold"
          className="w-full bg-primary hover:bg-primary-dark"
          onClick={onContact}
        >
          {t("contactUs")}
          <IconArrowRight className="text-white" size={18} />
        </Button>
      </div>
    </aside>
  );
}

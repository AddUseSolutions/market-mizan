import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useSearchBarState } from "../hooks/useSearchBarState";
import { groupedTypeFilterOptions } from "../utils/propertyTypeOptions";
import { isAdminUser } from "../utils/roles";
import MultiSelectFilter from "./MultiSelectFilter";
import { cn } from "../utils/cn";
import {
  IconHouse,
  IconKey,
  IconSearch,
  IconBuilding,
  IconMapPin,
  IconBed,
  IconSliders,
  IconArrowRight
} from "./icons/HeroIcons";

function HeroSelect({ icon: Icon, label, value, onChange, children, className }) {
  return (
    <label className={cn("relative block min-w-0", className)}>
      <span className="sr-only">{label}</span>
      <div className="flex items-center gap-2 rounded-xl border border-line bg-white px-2.5 py-2">
        <Icon className="shrink-0 text-muted" size={16} />
        <select
          value={value}
          onChange={onChange}
          aria-label={label}
          className="min-w-0 flex-1 appearance-none bg-transparent text-sm font-medium text-text outline-none"
        >
          {children}
        </select>
        <svg className="pointer-events-none shrink-0 text-muted" width="14" height="14" viewBox="0 0 24 24" aria-hidden>
          <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </div>
    </label>
  );
}

export default function HeroSearchCard({ onOpenMoreFilters, onAfterSubmit = null, compact = false }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const {
    search,
    setSearch,
    property_types,
    setPropertyTypes,
    bedrooms,
    setBedrooms,
    areas,
    setAreas,
    areaChoices,
    listingModeUrl,
    submit,
    toggleListingModeNav
  } = useSearchBarState({
    showListingMode: false,
    syncListingModeFromUrl: true,
    onAfterSubmit
  });

  const buyActive = listingModeUrl === "for_sale";
  const rentActive = listingModeUrl === "for_rent";

  const typeOptions = groupedTypeFilterOptions({ includeAdminOnly: isAdminUser(user) });

  const modeSegment = (active) =>
    cn(
      "flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold transition-colors",
      active
        ? "bg-primary text-white shadow-soft"
        : "border border-line bg-white text-muted"
    );

  const modeIconClass = (active) => (active ? "text-white" : "text-muted");

  return (
    <form
      onSubmit={submit}
      className={cn(
        "w-full max-w-xl rounded-2xl bg-white shadow-hero-card transition-[padding,box-shadow] duration-300",
        compact ? "p-2 sm:p-2.5" : "p-3 sm:p-3.5"
      )}
    >
      <div
        className={cn("grid grid-cols-2 gap-1.5", compact ? "mb-1.5" : "mb-2.5")}
        role="tablist"
        aria-label={t("searchBuy")}
      >
        <button
          type="button"
          role="tab"
          aria-selected={buyActive}
          className={cn(modeSegment(buyActive), compact && "h-9 text-xs")}
          onClick={() => toggleListingModeNav("for_sale")}
        >
          <IconHouse className={modeIconClass(buyActive)} size={compact ? 16 : 18} />
          {t("searchBuy")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={rentActive}
          className={cn(modeSegment(rentActive), compact && "h-9 text-xs")}
          onClick={() => toggleListingModeNav("for_rent")}
        >
          <IconKey className={modeIconClass(rentActive)} size={compact ? 16 : 18} />
          {t("searchRent")}
        </button>
      </div>

      <div className={cn("flex items-center gap-2 rounded-xl border border-line bg-white px-2.5 py-2", compact ? "mb-1.5" : "mb-2")}>
        <IconSearch className="shrink-0 text-muted" size={16} />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-muted/70"
        />
      </div>

      {!compact ? (
        <>
          <div className="mb-2">
            <MultiSelectFilter
              icon={IconBuilding}
              label={t("searchType")}
              emptyLabel={t("searchType")}
              options={typeOptions}
              selected={property_types}
              onChange={setPropertyTypes}
              getOptionValue={(o) => o.value}
              getOptionLabel={(o) => t(o.labelKey)}
              compact
              menuPlacement="up"
            />
          </div>

          <div className="mb-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-[1fr_1fr_auto]">
            <MultiSelectFilter
              icon={IconMapPin}
              label={t("searchArea")}
              emptyLabel={t("searchArea")}
              options={areaChoices}
              selected={areas}
              onChange={setAreas}
              compact
              menuPlacement="up"
            />
            <HeroSelect icon={IconBed} label={t("searchBedrooms")} value={bedrooms} onChange={(e) => setBedrooms(e.target.value)}>
              <option value="">{t("searchBedrooms")}</option>
              <option value="1">1+</option>
              <option value="2">2+</option>
              <option value="3">3+</option>
              <option value="4">4+</option>
            </HeroSelect>
            {typeof onOpenMoreFilters === "function" ? (
              <button
                type="button"
                onClick={onOpenMoreFilters}
                aria-label={t("moreFilters")}
                title={t("moreFilters")}
                className="flex h-10 w-full items-center justify-center rounded-xl border border-line text-brand-deep transition-colors hover:border-primary hover:text-primary sm:w-10"
              >
                <IconSliders className="text-muted" size={16} />
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <div className="mb-1.5 flex gap-1.5">
          {typeof onOpenMoreFilters === "function" ? (
            <button
              type="button"
              onClick={onOpenMoreFilters}
              aria-label={t("moreFilters")}
              title={t("moreFilters")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line text-brand-deep transition-colors hover:border-primary hover:text-primary"
            >
              <IconSliders className="text-muted" size={16} />
            </button>
          ) : null}
          <button
            type="submit"
            className="flex h-9 min-w-0 flex-1 items-center justify-between rounded-xl bg-primary px-3 text-sm font-semibold text-white transition-colors hover:bg-primary-dark"
          >
            <span>{t("searchSubmit")}</span>
            <IconArrowRight size={16} />
          </button>
        </div>
      )}

      {!compact ? (
        <button
          type="submit"
          className="flex h-10 w-full items-center justify-between rounded-xl bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-dark"
        >
          <span>{t("searchSubmit")}</span>
          <IconArrowRight size={18} />
        </button>
      ) : null}
    </form>
  );
}

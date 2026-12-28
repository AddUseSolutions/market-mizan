import { useEffect, useState } from "react";
import { PHASE1 } from "../phase1/flag";
import { createPortal } from "react-dom";
import { Link, NavLink, useLocation } from "react-router-dom";
import { MainNavLinks } from "./MainNavLinks";
import { FollowLinks } from "./Social";
import { LanguageToggle, useLanguage } from "../context/LanguageContext";
import { useCompare } from "../context/CompareContext";
import { Container } from "./ui";
import { cn } from "../utils/cn";
import { ROLES, hasAnyRole } from "../constants/roles";
import { SHOW_FIND_AGENT } from "../constants/features";

const DASHBOARD_ROLES = [ROLES.ADMIN, ROLES.AGENCY_BROKER, ROLES.PREMIUM_BUYER, ROLES.PRIVATE_LANDLORD];

const navLink =
  "relative inline-flex px-2.5 py-1.5 text-sm font-medium text-muted transition-colors hover:text-primary";

function HeaderNavLink({ to, end, children, onClick, className }) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      className={({ isActive }) =>
        cn(navLink, isActive && "font-semibold text-primary", className)
      }
    >
      {({ isActive }) => (
        <>
          {children}
          {isActive ? (
            <span
              className="absolute -bottom-0.5 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-primary"
              aria-hidden
            />
          ) : null}
        </>
      )}
    </NavLink>
  );
}

function CompareGlyph({ size = 16 }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden className="shrink-0">
      <rect x="2" y="2" width="7" height="7" rx="1" fill="currentColor" />
      <rect x="11" y="2" width="7" height="7" rx="1" fill="currentColor" />
      <rect x="2" y="11" width="7" height="7" rx="1" fill="currentColor" />
      <rect x="11" y="11" width="7" height="7" rx="1" fill="currentColor" />
    </svg>
  );
}

function PlusGlyph({ size = 16 }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden className="shrink-0">
      <path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function CountBadge({ count }) {
  if (!count) return null;
  return (
    <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1 text-[11px] font-bold text-brand-deep shadow-sm">
      {count}
    </span>
  );
}

function useCompareHref() {
  const { items } = useCompare();
  const href =
    items.length >= 2
      ? `/compare?ids=${items.map((item) => encodeURIComponent(item.property_id)).join(",")}`
      : "/compare";
  return { href, count: items.length };
}

const compareBtn =
  "relative inline-flex items-center gap-1.5 rounded-xl border-2 border-primary px-3 py-1.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/5";
const listBtn =
  "inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-primary-dark";

export default function SiteHeader({ user, isAuthenticated, logout }) {
  const [navOpen, setNavOpen] = useState(false);
  const { t } = useLanguage();
  const location = useLocation();
  const { href: compareHref, count: compareCount } = useCompareHref();
  const showDashboard = isAuthenticated && hasAnyRole(user, ...DASHBOARD_ROLES);
  const showAdmin = isAuthenticated && hasAnyRole(user, ROLES.ADMIN);

  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") setNavOpen(false);
    };
    if (navOpen) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);

  useEffect(() => {
    document.body.style.overflow = navOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [navOpen]);

  const closeNav = () => setNavOpen(false);

  const mobileMenu = (
    <>
      <div
        className={cn(
          "fixed inset-0 z-[250] bg-black/50 backdrop-blur-sm transition-opacity duration-300 lg:hidden",
          navOpen ? "opacity-100" : "pointer-events-none opacity-0"
        )}
        onClick={closeNav}
        aria-hidden
      />

      <div
        className={cn(
          "fixed inset-y-0 right-0 z-[260] flex w-full max-w-sm flex-col bg-surface shadow-card transition-transform duration-300 ease-out lg:hidden",
          navOpen ? "translate-x-0" : "pointer-events-none translate-x-full"
        )}
        id="mobile-menu"
        role="dialog"
        aria-modal="true"
        aria-label={t("menu")}
        aria-hidden={!navOpen}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <span className="font-semibold font-heading text-brand-deep">{t("menu")}</span>
          <div className="flex items-center gap-2">
            <LanguageToggle compact />
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded-2xl border border-line text-xl text-brand-deep hover:bg-brand-muted"
              onClick={closeNav}
              aria-label={t("closeMenu")}
            >
              ×
            </button>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-4" aria-label={t("navMobile")}>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Link to="/list-your-property" className={cn(listBtn, "justify-center py-3")} onClick={closeNav}>
              <PlusGlyph />
              {t("footerListYourProperty")}
            </Link>
            <Link to={compareHref} className={cn(compareBtn, "justify-center py-2.5")} onClick={closeNav}>
              <CompareGlyph />
              {t("compareShort")}
              <CountBadge count={compareCount} />
            </Link>
          </div>
          <MainNavLinks
            user={user}
            onNavigate={closeNav}
            variant="mobile"
            showFullMenu
          />
          {!isAuthenticated ? (
            <Link
              to={PHASE1 ? "/account" : "/login"}
              className="mt-2 block rounded-2xl px-3 py-2.5 text-sm font-medium text-muted hover:bg-brand-muted hover:text-brand-deep"
              onClick={closeNav}
            >
              {t("signIn")}
            </Link>
          ) : (
            <button
              type="button"
              className="mt-2 block rounded-2xl px-3 py-2.5 text-left text-sm font-medium text-muted hover:bg-brand-muted hover:text-brand-deep"
              onClick={() => { logout(); closeNav(); }}
            >
              {t("signOut")}
            </button>
          )}
          <div className="mt-4 flex items-center gap-3 border-t border-line px-3 pt-4">
            <span className="text-sm font-medium text-muted">{t("followMizan")}</span>
            <FollowLinks />
          </div>
        </nav>
      </div>
    </>
  );

  return (
    <header className="border-b border-line bg-white">
      <Container className="grid h-16 grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="flex items-center gap-5">
          <Link to="/" className="shrink-0 lg:hidden" onClick={closeNav} aria-label="Mizan – Home">
            <img src="/logo-header-112.png" alt="Mizan" width="168" height="112" className="h-12 w-auto sm:h-14" />
          </Link>
          <nav className="hidden items-center gap-5 lg:flex" aria-label={t("footerExplore")}>
            <HeaderNavLink to="/" end onClick={closeNav}>
              {t("footerExplore")}
            </HeaderNavLink>
            <HeaderNavLink to="/insights" onClick={closeNav}>
              {t("navInsights")}
            </HeaderNavLink>
            {SHOW_FIND_AGENT ? (
              <HeaderNavLink to="/contact" onClick={closeNav}>
                {t("findAgent")}
              </HeaderNavLink>
            ) : null}
            {isAuthenticated ? (
              <HeaderNavLink to="/my-listings" onClick={closeNav}>
                {t("editListing")}
              </HeaderNavLink>
            ) : null}
            {showDashboard ? (
              <HeaderNavLink to="/dashboard" onClick={closeNav}>
                {t("myDashboard")}
              </HeaderNavLink>
            ) : null}
          </nav>
          <FollowLinks className="hidden border-l border-line pl-4 lg:flex" size={16} />
        </div>

        <div className="hidden justify-center lg:flex">
          <Link to="/" className="shrink-0" onClick={closeNav} aria-label="Mizan – Home">
            <img src="/logo-header-112.png" alt="Mizan" width="168" height="112" className="h-12 w-auto sm:h-14" />
          </Link>
        </div>

        <div className="col-start-3 flex items-center justify-end gap-1.5 sm:gap-2">
          <div className="hidden items-center gap-2.5 md:flex">
            <Link to={compareHref} className={compareBtn} onClick={closeNav}>
              <CompareGlyph />
              {t("compareShort")}
              <CountBadge count={compareCount} />
            </Link>
            <Link to="/list-your-property" className={listBtn} onClick={closeNav}>
              <PlusGlyph />
              {t("footerListYourProperty")}
            </Link>
            <LanguageToggle compact />
            {isAuthenticated ? (
              <>
                <HeaderNavLink to="/my-listings" onClick={closeNav} className="lg:hidden">
                  {t("editListing")}
                </HeaderNavLink>
                {showDashboard ? (
                  <HeaderNavLink to="/dashboard" onClick={closeNav} className="lg:hidden">
                    {t("myDashboard")}
                  </HeaderNavLink>
                ) : null}
                {PHASE1 ? (
                  <HeaderNavLink to="/account" onClick={closeNav}>
                    {t("navAccount")}
                  </HeaderNavLink>
                ) : null}
                <button type="button" className={navLink} onClick={() => { logout(); closeNav(); }}>
                  {t("signOut")}
                </button>
              </>
            ) : (
              <HeaderNavLink to={PHASE1 ? "/account" : "/login"} onClick={closeNav}>
                {t("signIn")}
              </HeaderNavLink>
            )}
          </div>

          <div className="flex items-center gap-1.5 md:hidden">
            <Link
              to={compareHref}
              className="relative flex h-11 w-11 items-center justify-center rounded-2xl border-2 border-primary text-primary"
              aria-label={t("compareShort")}
              onClick={closeNav}
            >
              <CompareGlyph size={18} />
              <CountBadge count={compareCount} />
            </Link>
            <Link
              to="/list-your-property"
              className="flex h-11 items-center gap-1 rounded-2xl bg-primary px-3 text-sm font-semibold text-white"
              aria-label={t("footerListYourProperty")}
              onClick={closeNav}
            >
              <PlusGlyph />
              <span className="hidden min-[400px]:inline">List</span>
            </Link>
          </div>

          <button
            type="button"
            className={cn(
              "relative flex h-11 w-11 flex-col items-center justify-center gap-1 rounded-2xl border border-line bg-white shadow-soft transition-colors lg:hidden",
              navOpen && "border-primary/30"
            )}
            onClick={() => setNavOpen((o) => !o)}
            aria-label={navOpen ? t("closeMenu") : t("openMenu")}
            aria-expanded={navOpen}
            aria-controls="mobile-menu"
          >
            <span className={cn("block h-0.5 w-5 bg-brand-deep transition-transform duration-200", navOpen && "translate-y-1.5 rotate-45")} />
            <span className={cn("block h-0.5 w-5 bg-brand-deep transition-opacity duration-200", navOpen && "opacity-0")} />
            <span className={cn("block h-0.5 w-5 bg-brand-deep transition-transform duration-200", navOpen && "-translate-y-1.5 -rotate-45")} />
          </button>
        </div>
      </Container>

      {typeof document !== "undefined" ? createPortal(mobileMenu, document.body) : null}
    </header>
  );
}

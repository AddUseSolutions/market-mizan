import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import HomePage from "./pages/HomePage";
import { ROLES } from "./constants/roles";
import ProtectedRoute from "./components/ProtectedRoute";
import SiteHeader from "./components/SiteHeader";
import SiteFooter from "./components/SiteFooter";
import ScrollToTop from "./components/ScrollToTop";
import CompareTray from "./components/CompareTray";
import WhatsAppFab from "./components/WhatsAppFab";
import RouteSeo from "./components/RouteSeo";
import { useAuth } from "./context/AuthContext";
import { CurrencyProvider } from "./context/CurrencyContext";

const PropertyDetailPage = lazy(() => import("./pages/PropertyDetailPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"));
const MarketIntelligencePage = lazy(() => import("./pages/MarketIntelligencePage"));
const CityMapPage = lazy(() => import("./pages/CityMapPage"));
const ContactPage = lazy(() => import("./pages/ContactPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const PrivacyPage = lazy(() => import("./pages/PrivacyPage"));
const TermsPage = lazy(() => import("./pages/TermsPage"));
const LegalNoticePage = lazy(() => import("./pages/LegalNoticePage"));
const SitemapPage = lazy(() => import("./pages/SitemapPage"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const SetPasswordPage = lazy(() => import("./pages/SetPasswordPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ListYourPropertyPage = lazy(() => import("./pages/ListYourPropertyPage"));
const ComparePage = lazy(() => import("./pages/ComparePage"));
const AccountPage = lazy(() => import("./phase1/AccountPage"));
const AlertsLandingPage = lazy(() => import("./pages/AlertsLandingPage"));
import { PHASE1 } from "./phase1/flag";
const NeighborhoodMapPage = lazy(() => import("./pages/NeighborhoodMapPage"));
const InsightsPage = lazy(() => import("./pages/InsightsPage"));
const AdvisorSectionPage = lazy(() => import("./pages/AdvisorSectionPage"));
const AdvisorArticlePage = lazy(() => import("./pages/AdvisorArticlePage"));
const MyListingsPage = lazy(() => import("./pages/MyListingsPage"));
const PremiumPlansPage = lazy(() => import("./pages/PremiumPlansPage"));

const DASHBOARD_ROLES = [ROLES.ADMIN, ROLES.AGENCY_BROKER, ROLES.PREMIUM_BUYER, ROLES.PRIVATE_LANDLORD];

function LegacySearchRedirect() {
  const location = useLocation();
  const suffix = location.search || "";
  return <Navigate to={`/${suffix}`} replace />;
}

const CANONICAL_PATHS = new Set([
  "/about",
  "/contact",
  "/premium",
  "/compare",
  "/login",
  "/list-your-property",
  "/privacy",
  "/terms",
  "/legal-notice",
  "/sitemap",
  "/neighborhoods",
  "/insights",
  "/my-listings",
  "/dashboard",
  "/dashboard/market-intelligence",
  "/analytics",
  "/admin",
  "/set-password",
  "/forgot-password"
]);

function CanonicalPathRedirect() {
  const { pathname, search, hash } = useLocation();
  let path = pathname;
  if (path.length > 1 && path.endsWith("/")) path = path.replace(/\/+$/, "");
  const lower = path.toLowerCase();
  if (CANONICAL_PATHS.has(lower) && pathname !== lower) {
    return <Navigate to={`${lower}${search}${hash}`} replace />;
  }
  return null;
}

function RouteFallback() {
  return (
    <div className="flex min-h-[100svh] items-start justify-center pt-24 text-sm text-muted" aria-busy="true">
      Loading…
    </div>
  );
}

function App() {
  const { isAuthenticated, user, logout } = useAuth();

  return (
    <CurrencyProvider>
    <div className="flex min-h-screen flex-col">
      <ScrollToTop />
      <CanonicalPathRedirect />
      <RouteSeo />
      <div className="sticky top-0 z-50">
        <SiteHeader user={user} isAuthenticated={isAuthenticated} logout={logout} />
      </div>
      <div className="flex-1 overflow-x-hidden">
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/set-password" element={<SetPasswordPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/list-your-property" element={<ListYourPropertyPage />} />
            <Route path="/search" element={<LegacySearchRedirect />} />
            <Route path="/property/:id" element={<PropertyDetailPage />} />
            <Route path="/compare" element={<ComparePage />} />
            {PHASE1 ? <Route path="/account" element={<AccountPage />} /> : null}
            {PHASE1 ? <Route path="/alerts" element={<AlertsLandingPage />} /> : null}
            <Route
              path="/my-listings"
              element={
                <ProtectedRoute>
                  <MyListingsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute allowedRoles={DASHBOARD_ROLES}>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/dashboard/city-map"
              element={
                <ProtectedRoute adminOnly>
                  <CityMapPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/dashboard/market-intelligence"
              element={
                <ProtectedRoute allowedRoles={[ROLES.ADMIN, ROLES.PREMIUM_BUYER]}>
                  <MarketIntelligencePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics"
              element={
                <ProtectedRoute adminOnly>
                  <AnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin"
              element={
                <ProtectedRoute adminOnly>
                  <AdminPage />
                </ProtectedRoute>
              }
            />
            <Route path="/neighborhoods" element={<NeighborhoodMapPage />} />
            <Route path="/insights" element={<InsightsPage />} />
            <Route path="/insights/:section" element={<AdvisorSectionPage />} />
            <Route path="/insights/:section/:article" element={<AdvisorArticlePage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/premium" element={<PremiumPlansPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/legal-notice" element={<LegalNoticePage />} />
            <Route path="/sitemap" element={<SitemapPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </div>
      <SiteFooter />
      <CompareTray />
      <WhatsAppFab />
    </div>
    </CurrencyProvider>
  );
}

export default App;

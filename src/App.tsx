// app/src/App.tsx
import { lazy, Suspense, useEffect, type ReactElement } from "react";
import {
  BrowserRouter,
  Navigate,
  Routes,
  Route,
  createRoutesFromChildren,
  useLocation,
} from "react-router-dom";

import { Layout } from "./components/Layout";
import { RoleProtectedRoute } from "./components/RoleProtectedRoute";
import { LoadingIndicator } from "./components/LoadingIndicator";
import { RouteErrorBoundary } from "./components/RouteErrorBoundary";
import { ScrollToTop } from "./components/ScrollToTop";
import { RouteSpeedInsights } from "./components/RouteSpeedInsights";
import { AdminRoute } from "./components/admin/AdminRoute";
import { lazyPage, preloadRoute } from "./lib/lazyPage";

// Lazy-loaded components
const Home = lazyPage(() => import("./pages/Home"));
const AuctionDetail = lazyPage(() => import("./pages/AuctionDetail"));
const Sell = lazyPage(() => import("./pages/Sell"));
const AdminDashboard = lazyPage(() => import("./pages/admin/AdminDashboard"));
const AdminModeration = lazyPage(() => import("./pages/admin/AdminModeration"));
const AdminLotReview = lazyPage(() => import("./pages/admin/AdminLotReview"));
const AdminAuctions = lazyPage(() => import("./pages/admin/AdminAuctions"));
const AdminAuctionDetail = lazyPage(
  () => import("./pages/admin/AdminAuctionDetail")
);
const AuctionGallery = lazyPage(() => import("./pages/AuctionGallery"));
const AuctionContainerDetail = lazyPage(
  () => import("./pages/AuctionContainerDetail")
);
const AdminMarketplace = lazyPage(
  () => import("./pages/admin/AdminMarketplace")
);
const AdminUsers = lazyPage(() => import("./pages/admin/AdminUsers"));
const AdminFinance = lazyPage(() => import("./pages/admin/AdminFinance"));
const AdminInvoice = lazyPage(() => import("./pages/admin/AdminInvoice"));
const AdminAnnouncements = lazyPage(
  () => import("./pages/admin/AdminAnnouncements")
);
const AdminSupport = lazyPage(() => import("./pages/admin/AdminSupport"));
const AdminAudit = lazyPage(() => import("./pages/admin/AdminAudit"));
const AdminEquipmentCatalog = lazyPage(
  () => import("./pages/admin/AdminEquipmentCatalog")
);
const AdminSettings = lazyPage(() => import("./pages/admin/AdminSettings"));
const AdminErrorReportingSettings = lazyPage(
  () => import("./pages/admin/AdminErrorReportingSettings")
);
const AdminErrorReports = lazyPage(
  () => import("./pages/admin/AdminErrorReports")
);
const AdminSEOSettings = lazyPage(
  () => import("./pages/admin/AdminSEOSettings")
);
const AdminApiAccess = lazyPage(() => import("./pages/admin/AdminApiAccess"));
const AdminBusinessInfo = lazyPage(
  () => import("./pages/admin/AdminBusinessInfo")
);
const AdminFAQ = lazyPage(() => import("./pages/admin/AdminFAQ"));
const AdminFees = lazyPage(() => import("./pages/admin/AdminFees"));
const AdminPerformance = lazyPage(
  () => import("./pages/admin/AdminPerformance")
);
const AdminDeposits = lazyPage(() => import("./pages/admin/AdminDeposits"));
const AdminPayments = lazyPage(() => import("./pages/admin/AdminPayments"));
const AdminSellerBios = lazyPage(() => import("./pages/admin/AdminSellerBios"));
const FAQ = lazyPage(() => import("./pages/FAQ"));
const LegalPage = lazyPage(() => import("./pages/LegalPage"));
const AdminLegal = lazyPage(() => import("./pages/admin/AdminLegal"));
const Login = lazyPage(() => import("./pages/Login"));
const SignUp = lazyPage(() => import("./pages/SignUp"));
const SellerPage = lazyPage(() => import("./pages/SellerPage"));
const SellerRedirect = lazyPage(() => import("./pages/SellerRedirect"));
const MyBids = lazyPage(() => import("./pages/dashboard/MyBids"));
const MyListings = lazyPage(() => import("./pages/dashboard/MyListings"));
const ReviewTopBid = lazyPage(() => import("./pages/dashboard/ReviewTopBid"));
const SaleDetails = lazyPage(() => import("./pages/dashboard/SaleDetails"));
const SellerStatement = lazyPage(
  () => import("./pages/dashboard/SellerStatement")
);
const InvoiceView = lazyPage(() => import("./pages/dashboard/InvoiceView"));
const InvoiceDetails = lazyPage(() => import("./pages/account/InvoiceDetails"));
const RegisterIndex = lazyPage(() => import("./pages/register/RegisterIndex"));
const DetailsStep = lazyPage(() => import("./pages/register/DetailsStep"));
const IdStep = lazyPage(() => import("./pages/register/IdStep"));
const AddressStep = lazyPage(() => import("./pages/register/AddressStep"));
const DepositStep = lazyPage(() => import("./pages/register/DepositStep"));
const RegistrationStatus = lazyPage(
  () => import("./pages/register/RegistrationStatus")
);
const Support = lazyPage(() => import("./pages/Support"));
const Notifications = lazyPage(() => import("./pages/Notifications"));
const MyTickets = lazyPage(() => import("./pages/help/MyTickets"));
const Account = lazyPage(() => import("./pages/account/Account"));
const SellerDetails = lazyPage(() => import("./pages/account/SellerDetails"));
const DepositPage = lazyPage(() => import("./pages/account/DepositPage"));
const AccountNotifications = lazyPage(
  () => import("./pages/account/NotificationsPage")
);
const NotFound = lazyPage(() => import("./pages/NotFound"));

// Dev-only design-system reference. `import.meta.env.DEV` is a build-time constant,
// so the import (and the page) is removed from production bundles.
const DesignSystem = import.meta.env.DEV
  ? lazy(() => import("./pages/DesignSystem"))
  : null;

/**
 * Global loading fallback for lazy-loaded routes.
 * @returns A loading spinner centered in the viewport
 */
const PageLoader = () => (
  // A screen high, so the footer is not seen and then pushed away.
  <div className="flex min-h-dvh items-center justify-center bg-background">
    <LoadingIndicator />
  </div>
);

/**
 * Wraps an element with a RouteErrorBoundary for per-route error isolation.
 *
 * @param element - The route element to wrap
 * @returns The wrapped element
 */
function withBoundary(element: ReactElement): ReactElement {
  return <RouteErrorBoundary>{element}</RouteErrorBoundary>;
}

/**
 * Sends the retired `/kyc` page to `/register`, keeping the query string
 * (for example `?callbackUrl=`).
 *
 * @returns A redirect
 */
function KycRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/register${search}`} replace />;
}

/**
 * Sends the retired `/settings` page to `/account`, keeping the query string.
 *
 * @returns A redirect
 */
function SettingsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/account${search}`} replace />;
}

/**
 * Wraps an Account page in the sign-in guard and an error boundary.
 *
 * @param page - The Account page
 * @returns The guarded page
 */
function accountRoute(page: ReactElement): ReactElement {
  return withBoundary(
    <RoleProtectedRoute allowedRole="any">{page}</RoleProtectedRoute>
  );
}

/**
 * Wraps a registration page in the sign-in guard and an error boundary.
 *
 * @param page - The registration page
 * @returns The guarded page
 */
function registerRoute(page: ReactElement): ReactElement {
  return withBoundary(
    <RoleProtectedRoute allowedRole="any">{page}</RoleProtectedRoute>
  );
}

/** The route table: rendered by `AppRoutes`, and matched to fetch pages early. */
const routeTree = (
  <>
    <Route path="/" element={<Home />} />
    <Route path="/login" element={<Login />} />
    <Route path="/sign-up" element={<SignUp />} />
    <Route path="/auction/:id" element={withBoundary(<AuctionDetail />)} />
    <Route path="/sellers/:slug" element={withBoundary(<SellerPage />)} />
    <Route path="/profile/:userId" element={withBoundary(<SellerRedirect />)} />
    <Route
      path="/sellers/:userId/listings"
      element={withBoundary(<SellerRedirect />)}
    />
    <Route
      path="/sellers/:userId/listings/sold"
      element={withBoundary(<SellerRedirect />)}
    />
    <Route
      path="/sell"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <Sell />
        </RoleProtectedRoute>
      )}
    />
    <Route path="/faq" element={<FAQ />} />
    <Route path="/terms" element={<LegalPage slug="terms" />} />
    <Route path="/privacy" element={<LegalPage slug="privacy" />} />
    <Route path="/paia" element={<LegalPage slug="paia" />} />
    <Route path="/auctions" element={<AuctionGallery />} />
    <Route
      path="/auctions/:id"
      element={withBoundary(<AuctionContainerDetail />)}
    />
    <Route
      path="/watchlist"
      element={<Navigate to="/dashboard/bids?tab=watching" replace />}
    />
    <Route
      path="/dashboard/bids"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <MyBids />
        </RoleProtectedRoute>
      )}
    />
    <Route
      path="/dashboard/listings"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <MyListings />
        </RoleProtectedRoute>
      )}
    />
    <Route
      path="/dashboard/listings/:lotId/review"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <ReviewTopBid />
        </RoleProtectedRoute>
      )}
    />
    <Route
      path="/dashboard/listings/:lotId/sale"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <SaleDetails />
        </RoleProtectedRoute>
      )}
    />
    <Route
      path="/dashboard/listings/:lotId/statement"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <SellerStatement />
        </RoleProtectedRoute>
      )}
    />
    <Route
      path="/dashboard/invoices/:documentId"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <InvoiceView />
        </RoleProtectedRoute>
      )}
    />
    <Route
      path="/account/invoice-details"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <InvoiceDetails />
        </RoleProtectedRoute>
      )}
    />
    <Route path="/admin/dashboard" element={<Navigate to="/admin" replace />} />
    <Route element={<AdminRoute />}>
      <Route path="/admin" element={<AdminDashboard />} />
      <Route path="/admin/lots" element={<AdminLotReview />} />
      <Route path="/admin/finance" element={<AdminFinance />} />
      <Route
        path="/admin/finance/invoices/:documentId"
        element={<AdminInvoice />}
      />
      <Route path="/admin/moderation" element={<AdminModeration />} />
      <Route path="/admin/marketplace" element={<AdminMarketplace />} />
      <Route path="/admin/auctions" element={<AdminAuctions />} />
      <Route path="/admin/auctions/:id" element={<AdminAuctionDetail />} />
      <Route path="/admin/users" element={<AdminUsers />} />
      <Route path="/admin/announcements" element={<AdminAnnouncements />} />
      <Route path="/admin/support" element={<AdminSupport />} />
      <Route path="/admin/audit" element={<AdminAudit />} />
      <Route
        path="/admin/equipment-catalog"
        element={<AdminEquipmentCatalog />}
      />
      <Route path="/admin/settings" element={<AdminSettings />} />
      <Route path="/admin/error-reports" element={<AdminErrorReports />} />
      <Route
        path="/admin/error-reporting"
        element={<AdminErrorReportingSettings />}
      />
      <Route path="/admin/seo" element={<AdminSEOSettings />} />
      <Route path="/admin/business-info" element={<AdminBusinessInfo />} />
      <Route path="/admin/api-access" element={<AdminApiAccess />} />
      <Route path="/admin/faq" element={<AdminFAQ />} />
      <Route path="/admin/legal" element={<AdminLegal />} />
      <Route path="/admin/fees" element={<AdminFees />} />
      <Route path="/admin/performance" element={<AdminPerformance />} />
      <Route path="/admin/deposits" element={<AdminDeposits />} />
      <Route path="/admin/payments" element={<AdminPayments />} />
      <Route path="/admin/seller-bios" element={<AdminSellerBios />} />
    </Route>
    <Route path="/kyc" element={<KycRedirect />} />
    <Route path="/register" element={registerRoute(<RegisterIndex />)} />
    <Route path="/register/details" element={registerRoute(<DetailsStep />)} />
    <Route path="/register/id" element={registerRoute(<IdStep />)} />
    <Route path="/register/address" element={registerRoute(<AddressStep />)} />
    <Route path="/register/deposit" element={registerRoute(<DepositStep />)} />
    <Route
      path="/register/status"
      element={registerRoute(<RegistrationStatus />)}
    />
    <Route path="/support" element={withBoundary(<Support />)} />
    <Route
      path="/support/tickets"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <MyTickets />
        </RoleProtectedRoute>
      )}
    />
    <Route
      path="/support/tickets/:ticketId"
      element={withBoundary(
        <RoleProtectedRoute allowedRole="any">
          <MyTickets />
        </RoleProtectedRoute>
      )}
    />
    <Route
      path="/notifications"
      element={
        <RoleProtectedRoute allowedRole="any">
          <Notifications />
        </RoleProtectedRoute>
      }
    />
    <Route
      path="/messages"
      element={<Navigate to="/support/tickets" replace />}
    />
    <Route
      path="/messages/:conversationId"
      element={<Navigate to="/support/tickets" replace />}
    />
    <Route path="/account" element={accountRoute(<Account />)} />
    <Route path="/account/seller" element={accountRoute(<SellerDetails />)} />
    <Route path="/account/deposit" element={accountRoute(<DepositPage />)} />
    <Route
      path="/account/notifications"
      element={accountRoute(<AccountNotifications />)}
    />
    <Route path="/settings" element={<SettingsRedirect />} />
    {DesignSystem ? (
      <Route path="/design-system" element={<DesignSystem />} />
    ) : null}
    <Route path="*" element={<NotFound />} />
  </>
);
const routeObjects = createRoutesFromChildren(routeTree);

/**
 * Renders the route table, fetching the current page's file at once rather
 * than after its sign-in guard has passed.
 *
 * @returns The matched route
 */
function AppRoutes() {
  const { pathname } = useLocation();
  useEffect(() => {
    preloadRoute(routeObjects, pathname);
  }, [pathname]);
  return (
    <>
      <ScrollToTop />
      <Routes>{routeTree}</Routes>
    </>
  );
}

/**
 * Mounts the client-side router and declares application routes within the main layout.
 *
 * Declared routes:
 * - "/" → Home
 * - "/login" → Login
 * - "/sign-up" → SignUp
 * - "/auction/:id" → AuctionDetail
 * - "/sellers/:slug" → SellerPage (public seller page, addressed by name slug)
 * - "/profile/:userId", "/sellers/:userId/listings", "/sellers/:userId/listings/sold"
 *   → SellerRedirect (replace-redirects to "/sellers/:slug"; no user id stays in a public URL)
 * - "/sell" → Sell (protected; drafts save to the server as you go)
 * - "/faq" → FAQ
 * - "/terms", "/privacy", "/paia" → LegalPage (published admin-edited markdown)
 * - "/auctions" → AuctionGallery (public gallery of past/present auctions)
 * - "/auctions/:id" → AuctionContainerDetail (public lot list for one auction)
 * - "/watchlist" → redirect to "/dashboard/bids?tab=watching"
 * - "/dashboard/bids" → MyBids (protected, allowedRole="any")
 * - "/dashboard/listings" → MyListings (protected, allowedRole="any")
 * - "/dashboard/listings/:lotId/review" → ReviewTopBid (seller's 48-hour decision)
 * - "/dashboard/listings/:lotId/sale" → SaleDetails (seller payout and collection)
 * - "/dashboard/listings/:lotId/statement" → SellerStatement (printable payout statement)
 * - "/dashboard/invoices/:documentId" → InvoiceView (printable tax invoice or credit note)
 * - "/account/invoice-details" → InvoiceDetails (what is printed on the user's invoices)
 * - "/admin/*" → Admin sub-routes (protected, allowedRole="admin"; each page renders AdminLayout once)
 *   - /admin (/admin/dashboard redirects to it), /admin/moderation
 *   - /admin/marketplace, /admin/lots, /admin/auctions, /admin/auctions/:id, /admin/users
 *   - /admin/finance, /admin/finance/invoices/:documentId, /admin/announcements, /admin/support
 *   - /admin/audit, /admin/settings, /admin/seo, /admin/faq, /admin/fees
 *   - /admin/performance, /admin/legal, /admin/deposits, /admin/payments
 *   - /admin/seller-bios
 * - "/register" → RegisterIndex (protected, allowedRole="any"; redirects to the first unfinished step)
 * - "/register/details", "/register/id", "/register/address", "/register/deposit",
 *   "/register/status" → registration steps (protected, allowedRole="any")
 * - "/kyc" → redirects to "/register", keeping the query string
 * - "/support" → Help contact tab
 * - "/support/tickets" and "/support/tickets/:ticketId" → My tickets (protected)
 * - "/notifications" → Notifications (protected, allowedRole="any")
 * - "/account" → Account (protected, allowedRole="any")
 * - "/account/seller", "/account/deposit", "/account/notifications" → Account sub-pages (protected)
 * - "/settings" → redirects to "/account", keeping the query string
 * - "/design-system" → DesignSystem (development builds only)
 * - "*" → NotFound (catch-all for unknown routes)
 *
 * @returns The root JSX element containing the BrowserRouter, layout and route definitions
 */
function App() {
  return (
    <BrowserRouter>
      <Layout>
        <Suspense fallback={<PageLoader />}>
          <AppRoutes />
        </Suspense>
      </Layout>
      <RouteSpeedInsights routes={routeObjects} />
    </BrowserRouter>
  );
}

export default App;

// app/src/App.tsx
import { lazy, Suspense, type ReactElement } from "react";
import {
  BrowserRouter,
  Navigate,
  Routes,
  Route,
  useLocation,
} from "react-router-dom";

import { Layout } from "./components/Layout";
import { RoleProtectedRoute } from "./components/RoleProtectedRoute";
import { LoadingIndicator } from "./components/LoadingIndicator";
import { RouteErrorBoundary } from "./components/RouteErrorBoundary";
import { AdminRoute } from "./components/admin/AdminRoute";

// Lazy-loaded components
const Home = lazy(() => import("./pages/Home"));
const AuctionDetail = lazy(() => import("./pages/AuctionDetail"));
const Sell = lazy(() => import("./pages/Sell"));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const AdminModeration = lazy(() => import("./pages/admin/AdminModeration"));
const AdminLotReview = lazy(() => import("./pages/admin/AdminLotReview"));
const AdminAuctions = lazy(() => import("./pages/admin/AdminAuctions"));
const AdminAuctionDetail = lazy(
  () => import("./pages/admin/AdminAuctionDetail")
);
const AuctionGallery = lazy(() => import("./pages/AuctionGallery"));
const AuctionContainerDetail = lazy(
  () => import("./pages/AuctionContainerDetail")
);
const AdminMarketplace = lazy(() => import("./pages/admin/AdminMarketplace"));
const AdminUsers = lazy(() => import("./pages/admin/AdminUsers"));
const AdminFinance = lazy(() => import("./pages/admin/AdminFinance"));
const AdminAnnouncements = lazy(
  () => import("./pages/admin/AdminAnnouncements")
);
const AdminSupport = lazy(() => import("./pages/admin/AdminSupport"));
const AdminAudit = lazy(() => import("./pages/admin/AdminAudit"));
const AdminEquipmentCatalog = lazy(
  () => import("./pages/admin/AdminEquipmentCatalog")
);
const AdminSettings = lazy(() => import("./pages/admin/AdminSettings"));
const AdminErrorReportingSettings = lazy(
  () => import("./pages/admin/AdminErrorReportingSettings")
);
const AdminErrorReports = lazy(() => import("./pages/admin/AdminErrorReports"));
const AdminSEOSettings = lazy(() => import("./pages/admin/AdminSEOSettings"));
const AdminBusinessInfo = lazy(() => import("./pages/admin/AdminBusinessInfo"));
const AdminFAQ = lazy(() => import("./pages/admin/AdminFAQ"));
const AdminFees = lazy(() => import("./pages/admin/AdminFees"));
const AdminPerformance = lazy(() => import("./pages/admin/AdminPerformance"));
const AdminDeposits = lazy(() => import("./pages/admin/AdminDeposits"));
const AdminPayments = lazy(() => import("./pages/admin/AdminPayments"));
const AdminSellerBios = lazy(() => import("./pages/admin/AdminSellerBios"));
const FAQ = lazy(() => import("./pages/FAQ"));
const LegalPage = lazy(() => import("./pages/LegalPage"));
const AdminLegal = lazy(() => import("./pages/admin/AdminLegal"));
const Login = lazy(() => import("./pages/Login"));
const SignUp = lazy(() => import("./pages/SignUp"));
const SellerPage = lazy(() => import("./pages/SellerPage"));
const SellerRedirect = lazy(() => import("./pages/SellerRedirect"));
const MyBids = lazy(() => import("./pages/dashboard/MyBids"));
const MyListings = lazy(() => import("./pages/dashboard/MyListings"));
const ReviewTopBid = lazy(() => import("./pages/dashboard/ReviewTopBid"));
const SaleDetails = lazy(() => import("./pages/dashboard/SaleDetails"));
const RegisterIndex = lazy(() => import("./pages/register/RegisterIndex"));
const DetailsStep = lazy(() => import("./pages/register/DetailsStep"));
const IdStep = lazy(() => import("./pages/register/IdStep"));
const AddressStep = lazy(() => import("./pages/register/AddressStep"));
const DepositStep = lazy(() => import("./pages/register/DepositStep"));
const RegistrationStatus = lazy(
  () => import("./pages/register/RegistrationStatus")
);
const Support = lazy(() => import("./pages/Support"));
const Notifications = lazy(() => import("./pages/Notifications"));
const MyTickets = lazy(() => import("./pages/help/MyTickets"));
const Account = lazy(() => import("./pages/account/Account"));
const SellerDetails = lazy(() => import("./pages/account/SellerDetails"));
const DepositPage = lazy(() => import("./pages/account/DepositPage"));
const AccountNotifications = lazy(
  () => import("./pages/account/NotificationsPage")
);
const NotFound = lazy(() => import("./pages/NotFound"));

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
 * - "/admin/*" → Admin sub-routes (protected, allowedRole="admin"; each page renders AdminLayout once)
 *   - /admin (/admin/dashboard redirects to it), /admin/moderation
 *   - /admin/marketplace, /admin/lots, /admin/auctions, /admin/auctions/:id, /admin/users
 *   - /admin/finance, /admin/announcements, /admin/support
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
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login />} />
            <Route path="/sign-up" element={<SignUp />} />
            <Route
              path="/auction/:id"
              element={withBoundary(<AuctionDetail />)}
            />
            <Route
              path="/sellers/:slug"
              element={withBoundary(<SellerPage />)}
            />
            <Route
              path="/profile/:userId"
              element={withBoundary(<SellerRedirect />)}
            />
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
              path="/admin/dashboard"
              element={<Navigate to="/admin" replace />}
            />
            <Route element={<AdminRoute />}>
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/admin/lots" element={<AdminLotReview />} />
              <Route path="/admin/finance" element={<AdminFinance />} />
              <Route path="/admin/moderation" element={<AdminModeration />} />
              <Route path="/admin/marketplace" element={<AdminMarketplace />} />
              <Route path="/admin/auctions" element={<AdminAuctions />} />
              <Route
                path="/admin/auctions/:id"
                element={<AdminAuctionDetail />}
              />
              <Route path="/admin/users" element={<AdminUsers />} />
              <Route
                path="/admin/announcements"
                element={<AdminAnnouncements />}
              />
              <Route path="/admin/support" element={<AdminSupport />} />
              <Route path="/admin/audit" element={<AdminAudit />} />
              <Route
                path="/admin/equipment-catalog"
                element={<AdminEquipmentCatalog />}
              />
              <Route path="/admin/settings" element={<AdminSettings />} />
              <Route
                path="/admin/error-reports"
                element={<AdminErrorReports />}
              />
              <Route
                path="/admin/error-reporting"
                element={<AdminErrorReportingSettings />}
              />
              <Route path="/admin/seo" element={<AdminSEOSettings />} />
              <Route
                path="/admin/business-info"
                element={<AdminBusinessInfo />}
              />
              <Route path="/admin/faq" element={<AdminFAQ />} />
              <Route path="/admin/legal" element={<AdminLegal />} />
              <Route path="/admin/fees" element={<AdminFees />} />
              <Route path="/admin/performance" element={<AdminPerformance />} />
              <Route path="/admin/deposits" element={<AdminDeposits />} />
              <Route path="/admin/payments" element={<AdminPayments />} />
              <Route path="/admin/seller-bios" element={<AdminSellerBios />} />
            </Route>
            <Route path="/kyc" element={<KycRedirect />} />
            <Route
              path="/register"
              element={registerRoute(<RegisterIndex />)}
            />
            <Route
              path="/register/details"
              element={registerRoute(<DetailsStep />)}
            />
            <Route path="/register/id" element={registerRoute(<IdStep />)} />
            <Route
              path="/register/address"
              element={registerRoute(<AddressStep />)}
            />
            <Route
              path="/register/deposit"
              element={registerRoute(<DepositStep />)}
            />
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
            <Route
              path="/account/seller"
              element={accountRoute(<SellerDetails />)}
            />
            <Route
              path="/account/deposit"
              element={accountRoute(<DepositPage />)}
            />
            <Route
              path="/account/notifications"
              element={accountRoute(<AccountNotifications />)}
            />
            <Route path="/settings" element={<SettingsRedirect />} />
            {DesignSystem ? (
              <Route path="/design-system" element={<DesignSystem />} />
            ) : null}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </Layout>
    </BrowserRouter>
  );
}

export default App;

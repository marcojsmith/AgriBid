// app/src/components/admin/AdminLayout.tsx
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Megaphone,
  Gavel,
  Users,
  Clock,
  TrendingUp,
  ShieldCheck,
  LayoutDashboard,
  Hammer,
  LayoutGrid,
  DollarSign,
  Landmark,
  Banknote,
  UserPen,
  MessageSquare,
  FileText,
  Settings,
  Activity,
  Bug,
  Building2,
  Menu,
  X,
  CalendarClock,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAdminStats } from "@/hooks/useAdminStats";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { PAYOUTS_PATH } from "@/lib/payouts";

import { StatCard } from "./StatCard";

interface AdminLayoutProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  headerAction?: ReactNode;
  // stats prop removed, handled internally by context
  onAnnounce?: () => void;
}

interface SidebarNavProps {
  currentPath: string;
  /** The current query string ("?tab=payouts"), for deep-link entries. */
  currentSearch?: string;
  onNavigate?: () => void;
}

/** One admin menu entry; `path` may carry a query ("/admin/finance?tab=payouts"). */
interface SidebarItem {
  label: string;
  icon: LucideIcon;
  path: string;
}

/**
 * Whether a menu entry is the current page. An entry with a query matches
 * only when every one of its parameters is in the URL; a plain entry for the
 * same path (Finance) then steps aside so only one entry is highlighted.
 *
 * @param item - The menu entry
 * @param pathname - The current pathname
 * @param search - The current query string
 * @returns True when the entry should be highlighted
 */
function isNavItemActive(
  item: SidebarItem,
  pathname: string,
  search: string
): boolean {
  const queryAt = item.path.indexOf("?");
  const path = queryAt === -1 ? item.path : item.path.slice(0, queryAt);
  if (queryAt !== -1) {
    if (pathname !== path) return false;
    const current = new URLSearchParams(search);
    return [...new URLSearchParams(item.path.slice(queryAt + 1))].every(
      ([key, value]) => current.get(key) === value
    );
  }
  const matches =
    pathname === path ||
    (path === "/admin/auctions" && pathname.startsWith("/admin/auctions/")) ||
    (path === "/admin" && pathname === "/admin/dashboard");
  return (
    matches &&
    !SIDEBAR_ITEMS.some(
      (other) =>
        other !== item &&
        other.path.includes("?") &&
        isNavItemActive(other, pathname, search)
    )
  );
}

/**
 * Render the admin sidebar navigation links, highlighting the active route.
 *
 * @param props - Component props
 * @param props.currentPath - The current route pathname, used to highlight the active link
 * @param props.currentSearch - The current query string, for entries that deep-link to a tab
 * @param props.onNavigate - Optional callback invoked when a link is clicked (used to close the mobile drawer)
 * @returns The rendered navigation list
 */
function SidebarNav({
  currentPath,
  currentSearch = "",
  onNavigate,
}: SidebarNavProps) {
  return (
    <nav className="space-y-1">
      {SIDEBAR_ITEMS.map((item) => {
        const isActive = isNavItemActive(item, currentPath, currentSearch);
        return (
          <Link
            key={item.path}
            to={item.path}
            aria-current={isActive ? "page" : undefined}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-all group focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background outline-none",
              isActive
                ? "bg-primary text-primary-foreground shadow-lg shadow-primary/20"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <item.icon
              className={cn(
                "h-4 w-4",
                isActive
                  ? "text-primary-foreground"
                  : "text-muted-foreground group-hover:text-foreground"
              )}
            />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

const SIDEBAR_ITEMS: readonly SidebarItem[] = [
  { label: "Dashboard", icon: LayoutDashboard, path: "/admin" },
  { label: "Moderation", icon: ShieldCheck, path: "/admin/moderation" },
  { label: "Lots", icon: Hammer, path: "/admin/lots" },
  { label: "Auctions", icon: CalendarClock, path: "/admin/auctions" },
  { label: "Live Monitor", icon: Gavel, path: "/admin/marketplace" },
  { label: "Users", icon: Users, path: "/admin/users" },
  { label: "Finance", icon: DollarSign, path: "/admin/finance" },
  { label: "Payouts", icon: Wallet, path: PAYOUTS_PATH },
  { label: "Deposits", icon: Landmark, path: "/admin/deposits" },
  { label: "Payments", icon: Banknote, path: "/admin/payments" },
  { label: "Seller bios", icon: UserPen, path: "/admin/seller-bios" },
  { label: "Announcements", icon: Megaphone, path: "/admin/announcements" },
  { label: "Support", icon: MessageSquare, path: "/admin/support" },
  { label: "Equipment", icon: LayoutGrid, path: "/admin/equipment-catalog" },
  { label: "Audit", icon: FileText, path: "/admin/audit" },
  { label: "System", icon: Settings, path: "/admin/settings" },
  { label: "Business Info", icon: Building2, path: "/admin/business-info" },
  { label: "Error Reports", icon: Bug, path: "/admin/error-reports" },
];

/**
 * Render the admin layout with a persistent sidebar, KPI header and main content area.
 *
 * @param props - Properties controlling the layout: `children`, optional `title` and `subtitle`, and optional `onAnnounce` callback.
 * @returns The layout element containing the sidebar, KPI header and main content area.
 */
export function AdminLayout(props: AdminLayoutProps) {
  return <AdminLayoutContent {...props} />;
}

/**
 * Renders the admin layout content: sidebar navigation, KPI header and main content area.
 *
 * Reads admin statistics from context and displays stat cards when available; shows an Announce
 * button when `onAnnounce` is provided. `title` and `subtitle` appear in the header and
 * `children` are rendered as the main content.
 *
 * @param props - Properties controlling the layout content
 * @param props.children - Main content to render
 * @param props.title - Header title
 * @param props.subtitle - Header subtitle
 * @param props.compact - Hide the dashboard metrics and subtitle for focused admin screens.
 * @param props.headerAction - Optional page action in the header.
 * @param props.onAnnounce - Announcement callback
 * @returns The layout content element for admin pages
 */
function AdminLayoutContent({
  children,
  title = "Admin Dashboard",
  subtitle = "Global Marketplace Oversight",
  onAnnounce,
  compact = false,
  headerAction,
}: AdminLayoutProps) {
  const location = useLocation();
  const stats = useAdminStats();
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const drawerRef = useFocusTrap(isMobileNavOpen);

  useEffect(() => {
    if (!isMobileNavOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsMobileNavOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isMobileNavOpen]);

  return (
    <div className="flex min-h-[calc(100vh-64px)] bg-muted/30 [--btn-h:2.75rem] md:[--btn-h:2.25rem]">
      {/* Sidebar — desktop */}
      <aside className="hidden lg:flex w-64 border-r bg-background flex-col sticky top-16 h-[calc(100vh-64px)] shrink-0">
        <div className="p-6">
          <h2 className="text-xs font-medium text-muted-foreground mb-6">
            Management
          </h2>
          <SidebarNav
            currentPath={location.pathname}
            currentSearch={location.search}
          />
        </div>
      </aside>

      {/* Sidebar — mobile drawer */}
      {/* z-index stack: mobile nav overlay (z-[100]) > dialogs/toasts (z-50) > header (z-50) */}
      {isMobileNavOpen && (
        <div
          ref={drawerRef}
          data-testid="admin-mobile-nav-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Admin navigation"
          className="fixed inset-0 z-[100] lg:hidden"
        >
          <button
            type="button"
            className="absolute inset-0 bg-background/80 backdrop-blur-sm cursor-default"
            onClick={() => {
              setIsMobileNavOpen(false);
            }}
            aria-label="Close navigation overlay"
          />
          <div className="absolute inset-y-0 left-0 w-[280px] bg-background border-r flex flex-col animate-in slide-in-from-left duration-200">
            <div className="p-6 flex-1 overflow-y-auto">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xs font-medium text-muted-foreground">
                  Management
                </h2>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 -mr-2"
                  onClick={() => {
                    setIsMobileNavOpen(false);
                  }}
                  aria-label="Close navigation"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <SidebarNav
                currentPath={location.pathname}
                currentSearch={location.search}
                onNavigate={() => {
                  setIsMobileNavOpen(false);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-w-0 overflow-x-hidden bg-background">
        <div className="flex flex-col min-h-full">
          {/* KPI Header */}
          <div
            className={cn(
              "flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 bg-background px-4 md:px-8 border-b",
              compact ? "py-2 md:py-3" : "py-4",
              compact && headerAction && "flex-row items-center gap-2"
            )}
          >
            <div
              className={cn(
                "flex items-center gap-3 w-full lg:w-auto",
                headerAction && "min-w-0"
              )}
            >
              <Button
                variant="outline"
                size="icon"
                className={cn(
                  "h-9 w-9 rounded-md lg:hidden shrink-0",
                  compact && "h-11 w-11 md:h-9 md:w-9"
                )}
                onClick={() => {
                  setIsMobileNavOpen(true);
                }}
                aria-label="Open navigation"
              >
                <Menu className="h-4 w-4" />
              </Button>
              <div className="space-y-0.5 min-w-0">
                <h1
                  className={cn(
                    "text-xl font-semibold tracking-tight flex items-center gap-2",
                    compact && "font-sans"
                  )}
                >
                  {!compact && (
                    <LayoutDashboard className="h-5 w-5 text-primary shrink-0" />
                  )}
                  <span className="truncate">{title}</span>
                </h1>
                {!compact && (
                  <p className="text-muted-foreground text-xs font-medium">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            <div
              className={cn(
                "flex gap-4 items-center",
                compact && !onAnnounce && !headerAction && "hidden"
              )}
            >
              {headerAction}
              {onAnnounce && (
                <Button
                  variant="outline"
                  className="gap-2 border rounded-md h-9 text-xs font-medium"
                  onClick={onAnnounce}
                >
                  <Megaphone className="h-3.5 w-3.5" /> Announce
                </Button>
              )}

              {!compact && stats && (
                <div className="flex flex-wrap gap-2">
                  <StatCard
                    label="Online Users"
                    value={stats.liveUsers}
                    icon={<Activity className="h-3 w-3" />}
                    color="text-success"
                    padding="p-2"
                    className="min-w-[100px] h-14"
                    iconSize="h-8 w-8"
                  />
                  <StatCard
                    label="Users"
                    value={stats.totalUsers}
                    icon={<Users className="h-3 w-3" />}
                    padding="p-2"
                    className="min-w-[100px] h-14"
                    iconSize="h-8 w-8"
                  />
                  <StatCard
                    label="Moderation"
                    value={stats.pendingReview}
                    icon={<Clock className="h-3 w-3" />}
                    color={stats.pendingReview > 0 ? "text-warning" : ""}
                    padding="p-2"
                    className="min-w-[100px] h-14"
                    iconSize="h-8 w-8"
                  />
                  <StatCard
                    label="Growth"
                    value="—"
                    icon={<TrendingUp className="h-3 w-3" />}
                    color="text-primary"
                    padding="p-2"
                    className="min-w-[100px] h-14"
                    iconSize="h-8 w-8"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="flex-1 p-4 md:p-8 overflow-x-auto">{children}</div>
        </div>
      </main>
    </div>
  );
}

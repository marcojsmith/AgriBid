import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Megaphone, LayoutDashboard, Menu, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useFocusTrap } from "@/hooks/useFocusTrap";

import { AdminNav } from "./AdminNav";
import { useAdminNavState } from "./adminMenu";

interface AdminLayoutProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  titleDetail?: ReactNode;
  headerAction?: ReactNode;
  onAnnounce?: () => void;
}

/**
 * Render the admin shell: grouped menu (sidebar on desktop, drawer on phones),
 * page header and main content area. Each admin page renders this once and
 * supplies its own title, subtitle and actions.
 *
 * @param props - Properties controlling the layout: `children`, optional `title` and `subtitle`, and optional `onAnnounce` callback.
 * @returns The layout element containing the menu, header and main content area.
 */
export function AdminLayout(props: AdminLayoutProps) {
  return <AdminLayoutContent {...props} />;
}

/**
 * Renders the admin layout content: menu, header and main content area.
 *
 * Shows an Announce button when `onAnnounce` is provided. `title` and `subtitle`
 * appear in the header and `children` are rendered as the main content.
 *
 * @param props - Properties controlling the layout content
 * @param props.children - Main content to render
 * @param props.title - Header title
 * @param props.subtitle - Header subtitle
 * @param props.compact - Hide the header icon and subtitle for focused admin screens.
 * @param props.titleDetail - Optional detail below a compact title.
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
  titleDetail,
  headerAction,
}: AdminLayoutProps) {
  const location = useLocation();
  const nav = useAdminNavState(location.pathname, location.search);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const drawerRef = useFocusTrap(isMobileNavOpen);

  // Escape closes the phone menu; useFocusTrap returns focus to the menu button.
  useEffect(() => {
    if (!isMobileNavOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Claim the key, so the header menu under the drawer stays as it is.
      event.preventDefault();
      setIsMobileNavOpen(false);
    };
    // Capture: runs before the header menu's listener on the same key.
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isMobileNavOpen]);

  return (
    <div className="flex min-h-[calc(100vh-64px)] bg-muted/30 [--btn-h:2.75rem] md:[--btn-h:2.25rem]">
      {/* Menu: desktop sidebar */}
      <aside className="hidden lg:block print:hidden w-64 border-r bg-background sticky top-16 h-[calc(100vh-64px)] shrink-0 overflow-y-auto p-4">
        <AdminNav nav={nav} />
      </aside>

      {/* Menu: phone drawer */}
      {/* z-index stack: mobile nav overlay (z-[100]) > dialogs/toasts (z-50) > header (z-50) */}
      {isMobileNavOpen && (
        <div
          ref={drawerRef}
          data-testid="admin-mobile-nav-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Admin menu"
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
          <div className="absolute inset-y-0 left-0 w-[320px] max-w-full bg-background border-r flex flex-col animate-in slide-in-from-left duration-200">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 className="text-lg font-semibold tracking-tight">
                Admin menu
              </h2>
              <Button
                variant="outline"
                size="icon"
                className="h-11 w-11"
                onClick={() => {
                  setIsMobileNavOpen(false);
                }}
                aria-label="Close navigation"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <AdminNav
                nav={nav}
                onNavigate={() => {
                  setIsMobileNavOpen(false);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 overflow-x-hidden bg-background">
        <div className="flex flex-col min-h-full">
          <div
            className={cn(
              "flex justify-between items-center gap-4 bg-background px-4 md:px-8 border-b print:hidden",
              compact ? "py-2 md:py-3" : "py-4"
            )}
          >
            <div className="flex min-w-0 items-center gap-3">
              <Button
                variant="outline"
                size="icon"
                className="size-11 rounded-md lg:hidden"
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
                    compact && "font-sans",
                    titleDetail !== undefined && "text-section font-bold"
                  )}
                >
                  {!compact && (
                    <LayoutDashboard className="h-5 w-5 text-primary shrink-0" />
                  )}
                  <span className="truncate">{title}</span>
                </h1>
                {titleDetail}
                {!compact && (
                  <p className="text-muted-foreground text-xs font-medium">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            {(Boolean(headerAction) || onAnnounce !== undefined) && (
              <div className="flex shrink-0 items-center gap-4">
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
              </div>
            )}
          </div>

          <div className="flex-1 p-4 md:p-8 overflow-x-auto print:overflow-visible print:p-0">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

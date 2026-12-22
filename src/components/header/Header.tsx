// app/src/components/header/Header.tsx
import { useEffect, useRef, useState } from "react";
import { Link, matchPath, useLocation } from "react-router-dom";
import { Authenticated, Unauthenticated } from "convex/react";
import { ArrowRight, Menu, Phone, X } from "lucide-react";

import { useBranding } from "@/hooks/useBranding";
import { useSignOut } from "@/hooks/useSignOut";
import { useUserProfile } from "@/hooks/useUserProfile";
import { Button } from "@/components/ui/button";
import { cn, signInHref, signUpHref } from "@/lib/utils";
import { telLink } from "@/lib/homeSales";
import { NotificationDropdown } from "@/components/NotificationDropdown";

import { SearchBar } from "./SearchBar";
import { UserDropdown } from "./UserDropdown";

const NAV_LINKS: readonly { name: string; href: string }[] = [
  { name: "Sales", href: "/auctions" },
  { name: "Sell equipment", href: "/sell" },
  { name: "Help", href: "/faq" },
];

/**
 * Main application header component (design system Header).
 *
 * Phone: logo, a call icon (when a phone number is set), "Sell", the account
 * control and a menu button that opens the navigation and search. Desktop: the
 * navigation, search, the phone number and the account controls. Signed out it
 * shows "Sign in" and, from `md`, a filled "Register to bid"; signed in it
 * shows the notification bell, a "My bids" link and the account menu (avatar).
 *
 * Reads the signed-in user's profile from `UserProfileContext`, which the
 * layout provides, instead of subscribing to `users.getMyProfile` again.
 *
 * @returns A JSX.Element representing the application header
 */
export const Header = () => {
  const branding = useBranding();
  const userData = useUserProfile();
  const isLoadingProfile = userData === undefined;
  const role = userData?.profile?.role;
  const isVerified = userData?.profile?.isVerified;
  const kycStatus = userData?.profile?.kycStatus;

  const location = useLocation();
  const params = new URLSearchParams(location.search);
  // Routes decode each path segment before matching, keeping encoded slashes
  // inside their original segment. Mirror that behaviour for these links.
  let matchPathname = location.pathname;
  try {
    matchPathname = location.pathname
      .split("/")
      .map((segment) => decodeURIComponent(segment).replaceAll("/", "%2F"))
      .join("/");
  } catch {
    // React Router matches the original pathname when decoding fails.
  }
  const isAuthRoute = ["/login", "/sign-up"].some((path) =>
    matchPath({ path, caseSensitive: false, end: true }, matchPathname)
  );
  const bidNext =
    matchPath(
      { path: "/auction/:id", caseSensitive: false, end: true },
      matchPathname
    ) !== null && params.get("bid") === "next";
  // The sign-in and sign-up pages pass on the return path they were given.
  const returnTo = isAuthRoute
    ? (params.get("callbackUrl") ?? "/")
    : location.pathname + (bidNext ? "?bid=next" : "");
  const loginHref =
    isAuthRoute && returnTo === "/" ? "/login" : signInHref(returnTo);
  const registerHref = signUpHref(returnTo);
  // The menu is open for the page it was opened on, so it closes by itself
  // when the route changes.
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const menuOpen = menuPath === location.pathname;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  // Escape closes the menu and puts focus back on its button. A popover or
  // sheet opened above it handles its own Escape and marks the event.
  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // In a field, Escape belongs to the field while it has text to clear,
      // and one outside the menu (the desktop search) never closes it.
      const field = event.target;
      if (
        field instanceof HTMLInputElement &&
        (field.value !== "" || field.closest("#mobile-menu") === null)
      ) {
        return;
      }
      setMenuPath(null);
      menuButtonRef.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);
  const activePath = /^\/support(?:\/|$)/.test(location.pathname)
    ? "/faq"
    : location.pathname;
  const telephone = branding?.businessInfo?.telephone?.trim() ?? "";
  const tel = telLink(telephone);

  const handleSignOut = useSignOut();

  if (
    location.pathname === "/admin/lots" &&
    !params.has("lotId") &&
    params.get("view") !== "all"
  ) {
    return (
      <header className="sticky top-0 z-40 flex h-13 items-center gap-3 border-b border-border bg-background px-4 md:h-16 md:px-7">
        <Link
          to="/admin"
          className="rounded-sm font-display text-section font-bold tracking-tight text-primary"
        >
          AgriBid
        </Link>
        <span className="border-l border-border pl-3 text-sm text-muted-foreground">
          Admin
        </span>
        <div className="ml-auto flex items-center gap-2">
          {/* The admin Lots list has the bell too, like every other admin page. */}
          <Authenticated>
            <NotificationDropdown />
          </Authenticated>
          <Link
            to="/"
            aria-label="View marketplace"
            className="inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold hover:text-primary"
          >
            <span className="hidden sm:inline">View marketplace</span>
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-50 border-b bg-background">
      <div className="mx-auto max-w-page px-3 min-[400px]:px-4 h-14 md:h-16 flex items-center gap-2 md:gap-6">
        <Link
          to="/"
          className="inline-flex min-h-11 shrink-0 items-center rounded-sm font-display text-wordmark font-bold tracking-tight text-primary"
        >
          AgriBid
        </Link>

        <nav
          aria-label="Main navigation"
          className="hidden lg:flex gap-6 text-sm font-medium"
        >
          {NAV_LINKS.map((link) => (
            <Link
              key={link.name}
              to={link.href}
              aria-current={activePath === link.href ? "page" : undefined}
              className={cn(
                "rounded-sm transition-colors hover:text-primary",
                activePath === link.href
                  ? "text-foreground font-semibold"
                  : "text-muted-foreground"
              )}
            >
              {link.name}
            </Link>
          ))}
        </nav>

        {/* Global search: desktop */}
        <SearchBar
          id="search-desktop"
          className="hidden md:flex flex-1 max-w-md"
        />

        <div className="ml-auto flex items-center gap-1 sm:gap-2 shrink-0">
          {tel ? (
            <a
              href={tel}
              aria-label={`Call ${telephone}`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-sm text-sm font-medium hover:text-primary lg:px-2"
            >
              <Phone aria-hidden="true" className="size-5" />
              <span className="num hidden lg:inline">{telephone}</span>
            </a>
          ) : null}
          <Link
            to="/sell"
            className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-semibold hover:text-primary lg:hidden"
          >
            Sell
          </Link>

          <Authenticated>
            <NotificationDropdown />
            {/* Below 400 px the account menu lists My bids, so the header has room for its controls. */}
            <Link
              to="/dashboard/bids"
              className="hidden min-h-11 items-center rounded-sm px-2 text-sm font-semibold hover:text-primary min-[400px]:inline-flex"
            >
              My bids
            </Link>
            <UserDropdown
              userData={userData}
              isLoadingProfile={isLoadingProfile}
              isVerified={isVerified ?? false}
              kycStatus={kycStatus}
              role={role}
              onSignOut={handleSignOut}
            />
          </Authenticated>

          <Unauthenticated>
            <Link
              to={loginHref}
              className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-semibold hover:text-primary"
            >
              Sign in
            </Link>
            <Button asChild className="hidden h-10 md:inline-flex">
              <Link to={registerHref}>Register to bid</Link>
            </Button>
          </Unauthenticated>

          <Button
            ref={menuButtonRef}
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            onClick={() => {
              setMenuPath(menuOpen ? null : location.pathname);
            }}
          >
            {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </Button>
        </div>
      </div>

      <div
        id="mobile-menu"
        hidden={!menuOpen}
        className="lg:hidden border-t px-4 py-2"
      >
        {menuOpen ? (
          <div className="space-y-2">
            <SearchBar
              id="search-mobile"
              className="md:hidden"
              onSearch={() => {
                setMenuPath(null);
              }}
            />
            <nav aria-label="Menu" className="flex flex-col">
              {NAV_LINKS.map((link) => (
                <Link
                  key={link.name}
                  to={link.href}
                  onClick={() => {
                    setMenuPath(null);
                  }}
                  className="inline-flex min-h-11 items-center rounded-sm text-base font-medium"
                >
                  {link.name}
                </Link>
              ))}
            </nav>
          </div>
        ) : null}
      </div>
    </header>
  );
};

// app/src/components/header/UserDropdown.tsx
import { useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { toast } from "sonner";
import {
  CheckCircle2,
  Clock,
  FileText,
  Heart,
  Info,
  LogOut,
  MessageCircle,
  Search,
  ShieldAlert,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import { BottomSheet } from "@/components/ds/BottomSheet";
import { ThemeMenuItems, ThemePicker } from "@/components/ds/ThemePicker";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { initialsOf } from "@/lib/initials";
import { cn } from "@/lib/utils";
import type { UserDataWithProfile } from "@/types/auth";

import { useMenuHandover, type MenuHandover } from "./menuHandover";
import { AccountTrigger } from "./AccountTrigger";

export interface UserDropdownProps {
  userData: UserDataWithProfile | null | undefined;
  isLoadingProfile: boolean;
  isVerified: boolean;
  kycStatus: string | undefined;
  role: string | undefined;
  onSignOut: () => Promise<void>;
  /** What happened to the stand-in trigger while this loaded. */
  handover?: MenuHandover;
}

/** One link in the account menu. */
interface MenuLink {
  name: string;
  href: string;
  icon: LucideIcon;
  /** A count shown at the right edge. */
  badge?: { text: string; label: string; urgent: boolean };
}

/**
 * Builds the menu links in the order of the `menu` frame: Auctions, My bids,
 * Watching, My listings (sellers), Account, Help, My tickets, and Admin for
 * admins.
 *
 * @param input - What decides the list
 * @param input.role - The user's role
 * @param input.unpaidLots - Won lots awaiting payment
 * @returns The links
 */
function buildLinks(input: {
  role: string | undefined;
  unpaidLots: number;
}): MenuLink[] {
  const { role, unpaidLots } = input;
  const links: MenuLink[] = [
    { name: "Sales", href: "/auctions", icon: Search },
    {
      name: "My bids",
      href: "/dashboard/bids",
      icon: Clock,
      badge:
        unpaidLots > 0
          ? {
              text: String(unpaidLots),
              label: `${String(unpaidLots)} to pay`,
              urgent: true,
            }
          : undefined,
    },
    { name: "Watching", href: "/dashboard/bids?tab=watching", icon: Heart },
  ];
  if (role === "seller" || role === "admin") {
    links.push({
      name: "My listings",
      href: "/dashboard/listings",
      icon: FileText,
    });
  }
  links.push(
    { name: "Account", href: "/account", icon: UserRound },
    { name: "Help", href: "/faq", icon: Info },
    { name: "My tickets", href: "/support/tickets", icon: MessageCircle }
  );
  if (role === "admin") {
    links.push({ name: "Admin", href: "/admin", icon: ShieldAlert });
  }
  return links;
}

/**
 * Whether a menu link is the one for the page being shown. A link matches on
 * path and on every query parameter it names; one without a query ("My bids")
 * gives way to a sibling that names the current query ("Watching" on
 * `?tab=watching`).
 *
 * @param link - The link to test
 * @param links - All the menu links
 * @param pathname - The current path
 * @param search - The current query string
 * @returns True when the link is for the current page
 */
function isLinkActive(
  link: MenuLink,
  links: MenuLink[],
  pathname: string,
  search: string
): boolean {
  const current = new URLSearchParams(search);
  const matches = (href: string): boolean => {
    const target = new URL(href, "https://agribid.local");
    return (
      target.pathname === pathname &&
      [...target.searchParams].every(([k, v]) => current.get(k) === v)
    );
  };
  if (!matches(link.href)) return false;
  const named = (href: string) =>
    [...new URL(href, "https://agribid.local").searchParams].length;
  return !links.some(
    (other) =>
      other !== link &&
      named(other.href) > named(link.href) &&
      matches(other.href)
  );
}

/**
 * The count at the right edge of a menu row. The row's link carries the spoken
 * label, so the number itself is hidden from screen readers.
 *
 * @param props - Component props
 * @param props.badge - The badge
 * @returns The badge
 */
function Count({ badge }: { badge: NonNullable<MenuLink["badge"]> }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "ml-auto flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1.5 text-xs font-bold",
        badge.urgent
          ? "bg-destructive text-primary-foreground"
          : "text-muted-foreground"
      )}
    >
      {badge.text}
    </span>
  );
}

/**
 * The account menu: the avatar opens a bottom sheet on a phone (the `menu`
 * frame) and a dropdown from `md`. Both hold the same links, "Finish
 * registration" until the user is verified, the theme choice and Sign out. "My bids" shows how
 * many won lots wait for payment. The seller's public page link lives in Account.
 *
 * @param props - Component props
 * @param props.userData - Optional user object; used to display the user's name when available
 * @param props.isLoadingProfile - When true, disables interaction and shows loading placeholders in the trigger
 * @param props.isVerified - Whether the user's identity is verified; controls the badge and the registration prompt
 * @param props.kycStatus - Verification status string (for example `"pending"`); used for the badge label
 * @param props.role - User role (for example `"admin"`); admins see the Admin link, sellers see My listings
 * @param props.onSignOut - Callback invoked when the user selects "Sign out"; errors are caught and shown in a toast
 * @param props.handover - What happened to the stand-in trigger while this loaded
 * @returns The account menu JSX
 */
export function UserDropdown({
  userData,
  isLoadingProfile,
  isVerified,
  kycStatus,
  role,
  onSignOut,
  handover,
}: UserDropdownProps) {
  const location = useLocation();
  const isPhone = useMediaQuery("(max-width: 767px)");
  const [sheetPath, setSheetPath] = useState<string | null>(null);
  // Open for the page it was opened on, so it closes when the route changes,
  // and is forgotten then, so going back does not open it again.
  const here = location.pathname + location.search;
  if (sheetPath !== null && sheetPath !== here) setSheetPath(null);
  const sheetOpen = sheetPath === here;
  const summary = useQuery(api.lotPayments.getMyPaymentSummary);
  const eligibility = useQuery(api.registration.getMyBidEligibility);
  const name = userData?.name?.trim() ?? "";
  const displayName = name.length > 0 ? name : "User";
  const initials = initialsOf(name, userData?.email ?? undefined);
  const links = buildLinks({
    role,
    unpaidLots: summary?.awaitingCount ?? 0,
  });

  const signOut = () => {
    onSignOut().catch((err: unknown) => {
      console.error("Sign out failed:", err);
      toast.error("Sign out failed. Please try again.");
    });
  };

  const closeSheet = () => {
    setSheetPath(null);
  };

  const registrationPrompt = isVerified ? null : (
    <Link
      to="/register"
      onClick={closeSheet}
      className="flex min-h-11 items-center gap-3 rounded-md border border-warning/20 bg-warning/10 p-3 text-warning"
    >
      <ShieldAlert aria-hidden="true" className="size-5" />
      <span className="flex flex-col">
        <span className="text-sm leading-none font-semibold">
          Finish registration
        </span>
        <span className="mt-0.5 text-xs font-medium opacity-80">
          Needed to bid and to sell
        </span>
      </span>
    </Link>
  );

  const openMenu = () => {
    setSheetPath(location.pathname + location.search);
  };
  const triggerRef = useRef<HTMLButtonElement>(null);
  useMenuHandover(triggerRef, handover, openMenu);
  const triggerProps = {
    ref: triggerRef,
    userData,
    isLoadingProfile,
    isVerified,
    kycStatus,
  };

  if (isPhone) {
    return (
      <>
        <AccountTrigger
          {...triggerProps}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onClick={openMenu}
        />
        <BottomSheet
          open={sheetOpen}
          onOpenChange={(open) => {
            setSheetPath(open ? location.pathname + location.search : null);
          }}
          title={displayName}
        >
          <div className="mb-2 flex items-center gap-3">
            <div
              aria-hidden="true"
              className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-base font-bold text-primary-foreground"
            >
              {initials}
            </div>
            {eligibility?.kind === "ok" ? (
              <p className="inline-flex items-center gap-1.5 rounded-sm bg-ok-soft px-2 py-0.5 text-sm font-semibold text-ok-fg">
                <CheckCircle2 aria-hidden="true" className="size-4" />
                You can bid
              </p>
            ) : null}
          </div>
          {registrationPrompt ? (
            <div className="mb-2">{registrationPrompt}</div>
          ) : null}
          <nav aria-label="Account menu">
            <ul className="m-0 list-none p-0">
              {links.map((link) => {
                const Icon = link.icon;
                return (
                  <li key={link.name} className="border-b border-border">
                    <Link
                      to={link.href}
                      onClick={closeSheet}
                      aria-label={
                        link.badge
                          ? `${link.name}, ${link.badge.label}`
                          : undefined
                      }
                      className="flex min-h-[52px] items-center gap-4 text-lead font-medium"
                    >
                      <Icon aria-hidden="true" className="size-5" />
                      {link.name}
                      {link.badge ? <Count badge={link.badge} /> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="mt-4 flex items-center justify-between gap-3">
            <span aria-hidden="true" className="text-lead font-medium">
              Theme
            </span>
            <ThemePicker />
          </div>
          <Button
            type="button"
            variant="outline"
            className="mt-4 w-full"
            onClick={signOut}
          >
            Sign out
          </Button>
        </BottomSheet>
      </>
    );
  }

  return (
    <DropdownMenu
      open={sheetOpen}
      onOpenChange={(open) => {
        setSheetPath(open ? location.pathname + location.search : null);
      }}
    >
      <DropdownMenuTrigger asChild>
        <AccountTrigger {...triggerProps} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-64 rounded-md border p-2 shadow-2xl"
      >
        {registrationPrompt ? (
          <DropdownMenuItem asChild className="mb-1 p-0">
            {registrationPrompt}
          </DropdownMenuItem>
        ) : null}
        {links.map((link) => {
          const Icon = link.icon;
          const isActive = isLinkActive(
            link,
            links,
            location.pathname,
            location.search
          );
          return (
            <DropdownMenuItem
              key={link.name}
              asChild
              className="rounded-md font-semibold text-sm h-11"
            >
              <Link
                to={link.href}
                aria-label={
                  link.badge ? `${link.name}, ${link.badge.label}` : undefined
                }
                className={cn(
                  "flex items-center gap-3 w-full",
                  isActive && "text-primary"
                )}
              >
                <Icon aria-hidden="true" className="size-4" />
                {link.name}
                {link.badge ? <Count badge={link.badge} /> : null}
              </Link>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <ThemeMenuItems />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={signOut}
          className="rounded-md font-semibold text-sm cursor-pointer focus:bg-destructive/10 focus:text-destructive text-destructive h-11 gap-3"
        >
          <LogOut aria-hidden="true" className="size-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

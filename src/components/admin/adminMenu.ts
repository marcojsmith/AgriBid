import { useState } from "react";
import {
  Clock,
  Gavel,
  CircleDollarSign,
  User,
  FileText,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

import { PAYOUTS_PATH } from "@/lib/payouts";

/** The five collapsible groups under Today. */
export type AdminNavGroupId =
  "lots-and-sales" | "money" | "people" | "content" | "system";

/** One admin menu entry; `to` may carry a query ("/admin/finance?tab=payouts"). */
export interface AdminNavItem {
  label: string;
  to: string;
  /** Other pathnames (exact or prefix ending in "/") that belong to this entry. */
  alsoPaths?: readonly string[];
}

/** A collapsible menu group. */
export interface AdminNavGroup {
  id: AdminNavGroupId;
  label: string;
  icon: LucideIcon;
  items: readonly AdminNavItem[];
}

/** The direct Today entry. `/admin/dashboard` is the retired alias. */
export const ADMIN_TODAY: AdminNavItem & { icon: LucideIcon } = {
  label: "Today",
  to: "/admin",
  icon: Clock,
  alsoPaths: ["/admin/dashboard"],
};

/**
 * The admin menu: Today plus five groups. Entries link to pages that exist
 * today (the mockup's per-queue deep links such as `?view=review` are not
 * built yet). Both the desktop sidebar and the phone menu read this one list.
 */
export const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    id: "lots-and-sales",
    label: "Lots and sales",
    icon: Gavel,
    items: [
      { label: "Lots", to: "/admin/lots" },
      {
        label: "Sales",
        to: "/admin/auctions",
        alsoPaths: ["/admin/auctions/"],
      },
      { label: "Live monitor", to: "/admin/marketplace" },
      { label: "Moderation", to: "/admin/moderation" },
      { label: "Equipment catalogue", to: "/admin/equipment-catalog" },
    ],
  },
  {
    id: "money",
    label: "Money",
    icon: CircleDollarSign,
    items: [
      { label: "Payments", to: "/admin/payments" },
      { label: "Deposits and refunds", to: "/admin/deposits" },
      { label: "Payouts", to: PAYOUTS_PATH },
      { label: "Finance", to: "/admin/finance" },
      { label: "Accounting", to: "/admin/finance?tab=accounting" },
      {
        label: "Invoices",
        to: "/admin/finance?tab=invoices",
        alsoPaths: ["/admin/finance/invoices/"],
      },
      { label: "Fee settings", to: "/admin/fees" },
    ],
  },
  {
    id: "people",
    label: "People",
    icon: User,
    items: [
      { label: "Users and verification", to: "/admin/users" },
      { label: "Seller bios", to: "/admin/seller-bios" },
      { label: "Support inbox", to: "/admin/support" },
    ],
  },
  {
    id: "content",
    label: "Content",
    icon: FileText,
    items: [
      { label: "Announcements", to: "/admin/announcements" },
      { label: "FAQs", to: "/admin/faq" },
      { label: "Legal pages", to: "/admin/legal" },
      { label: "Search settings", to: "/admin/seo" },
    ],
  },
  {
    id: "system",
    label: "System",
    icon: ShieldCheck,
    items: [
      { label: "Settings", to: "/admin/settings" },
      { label: "Business info", to: "/admin/business-info" },
      { label: "API access", to: "/admin/api-access" },
      { label: "Performance", to: "/admin/performance" },
      { label: "Audit log", to: "/admin/audit" },
      {
        label: "Error reports",
        to: "/admin/error-reports",
        alsoPaths: ["/admin/error-reporting"],
      },
    ],
  },
];

/** Where the open group is remembered between visits to Today. */
const STORAGE_KEY = "agribid.admin.navGroup";

/** The entry that matches the current URL, if any. */
export interface ActiveAdminNav {
  /** The group holding the active entry; null for Today or an unknown page. */
  groupId: AdminNavGroupId | null;
  /** The `to` of the active entry (Today included); null when nothing matches. */
  to: string | null;
}

/**
 * Split an entry's `to` into its pathname and query string.
 *
 * @param to - A path with an optional query
 * @returns The pathname and the query (without the "?")
 */
function splitTo(to: string): { path: string; query: string } {
  const at = to.indexOf("?");
  return at === -1
    ? { path: to, query: "" }
    : { path: to.slice(0, at), query: to.slice(at + 1) };
}

/**
 * Whether an entry matches the URL. On its own path, an entry with a query
 * matches only when every one of its parameters is in the URL.
 *
 * @param item - The menu entry
 * @param pathname - The current pathname
 * @param search - The current query string
 * @returns True when the entry matches
 */
function matchesItem(
  item: AdminNavItem,
  pathname: string,
  search: string
): boolean {
  const { path, query } = splitTo(item.to);
  const pathMatches =
    pathname === path ||
    (item.alsoPaths ?? []).some((also) =>
      also.endsWith("/") ? pathname.startsWith(also) : pathname === also
    );
  if (!pathMatches) return false;
  // The query names a tab of `path`; the other paths have none.
  if (query === "" || pathname !== path) return true;
  const current = new URLSearchParams(search);
  return [...new URLSearchParams(query)].every(
    ([key, value]) => current.get(key) === value
  );
}

/**
 * Find the one menu entry for a URL. An entry with a query (Payouts) wins over
 * a plain entry for the same path (Finance), so only one entry is highlighted.
 *
 * @param pathname - The current pathname
 * @param search - The current query string
 * @returns The active entry and its group
 */
export function findActiveAdminNav(
  pathname: string,
  search: string
): ActiveAdminNav {
  if (matchesItem(ADMIN_TODAY, pathname, search)) {
    return { groupId: null, to: ADMIN_TODAY.to };
  }
  let plain: ActiveAdminNav | null = null;
  for (const group of ADMIN_NAV_GROUPS) {
    for (const item of group.items) {
      if (!matchesItem(item, pathname, search)) continue;
      const found = { groupId: group.id, to: item.to };
      if (item.to.includes("?")) return found;
      plain ??= found;
    }
  }
  return plain ?? { groupId: null, to: null };
}

/**
 * Whether a value is one of the group ids.
 *
 * @param value - Any stored value
 * @returns True for a known group id
 */
function isGroupId(value: unknown): value is AdminNavGroupId {
  return ADMIN_NAV_GROUPS.some((group) => group.id === value);
}

/**
 * Read the remembered group; storage may be missing or blocked.
 *
 * @returns The stored group id, or null
 */
function readStoredGroup(): AdminNavGroupId | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isGroupId(stored) ? stored : null;
  } catch {
    return null;
  }
}

/**
 * Remember the open group; storage may be missing or blocked.
 *
 * @param groupId - The group now open, or null when all are closed
 */
function writeStoredGroup(groupId: AdminNavGroupId | null): void {
  try {
    if (groupId === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, groupId);
  } catch {
    // Remembering the group is a convenience; ignore blocked storage.
  }
}

/** The shared menu state used by the desktop sidebar and the phone menu. */
export interface AdminNavState extends ActiveAdminNav {
  /** The expanded group, if any. */
  openGroup: AdminNavGroupId | null;
  /** Expand a group in place (collapsing the open one), or collapse it again. */
  toggleGroup: (groupId: AdminNavGroupId) => void;
}

/**
 * Menu state for one admin page. On a page inside a group that group is open;
 * on Today the last expanded group is restored from localStorage.
 *
 * @param pathname - The current pathname
 * @param search - The current query string
 * @returns The active entry, the open group and a toggle
 */
export function useAdminNavState(
  pathname: string,
  search: string
): AdminNavState {
  const active = findActiveAdminNav(pathname, search);
  const [openGroup, setOpenGroup] = useState<AdminNavGroupId | null>(
    () => active.groupId ?? readStoredGroup()
  );
  const [syncedGroup, setSyncedGroup] = useState(active.groupId);
  if (syncedGroup !== active.groupId) {
    // Moving to another page opens that page's group.
    setSyncedGroup(active.groupId);
    if (active.groupId !== null) setOpenGroup(active.groupId);
  }

  const toggleGroup = (groupId: AdminNavGroupId) => {
    const next = openGroup === groupId ? null : groupId;
    setOpenGroup(next);
    writeStoredGroup(next);
  };

  return { ...active, openGroup, toggleGroup };
}

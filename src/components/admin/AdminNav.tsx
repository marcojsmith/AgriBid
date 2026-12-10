import { useId } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

import { ADMIN_NAV_GROUPS, ADMIN_TODAY, type AdminNavState } from "./adminMenu";

/** Shared row styling: 44 px tall on phones, tighter from `lg`, visible focus. */
const ROW =
  "flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:min-h-9";

interface AdminNavProps {
  /** Menu state from `useAdminNavState`, shared by the sidebar and the phone menu. */
  nav: AdminNavState;
  /** Called when a link is chosen (the phone menu closes itself). */
  onNavigate?: () => void;
}

/**
 * The admin menu: Today, five collapsible groups and a link back to the
 * marketplace. Group headers are buttons with `aria-expanded`; the page's own
 * group is open and its link carries `aria-current="page"`.
 *
 * @param props - Component props
 * @param props.nav - Shared menu state
 * @param props.onNavigate - Optional callback when a link is chosen
 * @returns The navigation landmark
 */
export function AdminNav({ nav, onNavigate }: AdminNavProps) {
  // The menu is mounted twice while the phone drawer is open (sidebar + drawer),
  // so panel ids need a per-instance prefix to stay unique.
  const idPrefix = useId();
  const todayActive = nav.to === ADMIN_TODAY.to;
  return (
    <nav aria-label="Admin">
      <ul className="space-y-1">
        <li>
          <Link
            to={ADMIN_TODAY.to}
            aria-current={todayActive ? "page" : undefined}
            onClick={onNavigate}
            className={cn(
              ROW,
              "font-semibold",
              todayActive
                ? "bg-primary text-primary-foreground"
                : "text-foreground hover:bg-muted"
            )}
          >
            <ADMIN_TODAY.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            {ADMIN_TODAY.label}
          </Link>
        </li>
        {ADMIN_NAV_GROUPS.map((group) => {
          const isOpen = nav.openGroup === group.id;
          const holdsActive = nav.groupId === group.id;
          const panelId = `${idPrefix}-admin-nav-${group.id}`;
          return (
            <li key={group.id}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => {
                  nav.toggleGroup(group.id);
                }}
                className={cn(
                  ROW,
                  "justify-between font-semibold text-foreground hover:bg-muted",
                  holdsActive && "text-primary"
                )}
              >
                <span className="flex items-center gap-3">
                  <group.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {group.label}
                </span>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                    isOpen && "rotate-180"
                  )}
                  aria-hidden="true"
                />
              </button>
              <ul id={panelId} hidden={!isOpen} className="space-y-0.5 pb-1">
                {group.items.map((item) => {
                  const isActive = nav.to === item.to;
                  return (
                    <li key={item.to}>
                      <Link
                        to={item.to}
                        aria-current={isActive ? "page" : undefined}
                        onClick={onNavigate}
                        className={cn(
                          ROW,
                          "pl-10",
                          isActive
                            ? "bg-primary font-medium text-primary-foreground"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground"
                        )}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 border-t pt-3">
        <Link
          to="/"
          onClick={onNavigate}
          className={cn(
            ROW,
            "justify-between font-medium text-foreground hover:bg-muted"
          )}
        >
          View marketplace
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </nav>
  );
}

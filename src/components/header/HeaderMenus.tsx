import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { useLocation, useNavigate } from "react-router-dom";

import { useMediaQuery } from "@/hooks/useMediaQuery";

import { AccountTrigger } from "./AccountTrigger";
import { BellButton } from "./BellButton";
import { loadMenus } from "./loadMenus";
import type { MenuHandover } from "./menuHandover";
import type { UserDropdownProps } from "./UserDropdown";

type Menus = Awaited<ReturnType<typeof loadMenus>>;

/** Loads that have finished, so a header mounted later needs no stand-in. */
const loaded = new WeakMap<Promise<Menus>, Menus>();

/**
 * The state shared by the two stand-ins: fetches the menu chunk at once,
 * remembers a tap and keyboard focus until it arrives. A tap after a failed
 * load tries again; if the tap cannot be served (that load fails, or there is
 * no connection) it goes to the matching page instead. Going to a page unmounts
 * the current one first, so a form saves what is left before the stale-file
 * reload there (`chunkReload.ts`); reloading from here could lose it.
 *
 * @param fallback - The page that does what the menu would
 * @returns The loaded module, or the props the stand-in trigger needs
 */
function useMenu(fallback: string) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const path = pathname + search;
  const [menus, setMenus] = useState(() => loaded.get(loadMenus()));
  const [failed, setFailed] = useState(false);
  // Counts the retries, so each one runs the load again.
  const [attempt, setAttempt] = useState(0);
  // The page the trigger was tapped on. A tap does not outlive its page.
  const [tapped, setTapped] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // Forgotten on leaving the page, so coming back cannot open the menu.
  if (tapped !== null && tapped !== path) setTapped(null);
  const waiting = tapped === path;

  useEffect(() => {
    if (menus) return;
    let current = true;
    const promise = loadMenus();
    promise.then(
      (module) => {
        loaded.set(promise, module);
        if (!current) return;
        setFocused(document.activeElement === trigger.current);
        setMenus(module);
      },
      (error: unknown) => {
        console.error("Header menu failed to load:", error);
        if (current) setFailed(true);
      }
    );
    return () => {
      current = false;
    };
  }, [menus, attempt]);

  useEffect(() => {
    if (failed && waiting) void navigate(fallback);
  }, [failed, waiting, navigate, fallback]);

  const tap = () => {
    if (failed) {
      if (!navigator.onLine) {
        void navigate(fallback);
        return;
      }
      setFailed(false);
      setAttempt((count) => count + 1);
    }
    setTapped(path);
  };

  const handover: MenuHandover = { open: waiting, focus: focused };
  return {
    menus,
    handover,
    standIn: {
      ref: trigger,
      "aria-expanded": waiting,
      "aria-busy": waiting && !failed,
      onClick: tap,
      // The loaded menu may replace the button before the click: count the
      // press. After a failure only the click counts, so it is handled once.
      onPointerDown: (event: PointerEvent) => {
        if (event.button === 0 && !failed) setTapped(path);
      },
      // A press that became a scroll is not a tap.
      onPointerCancel: () => {
        setTapped(null);
      },
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key !== "ArrowDown") return;
        event.preventDefault();
        tap();
      },
    },
  };
}

/**
 * The header's notification bell. The button and its unread count show at
 * once; the panel is downloaded after them.
 *
 * @returns The bell
 */
export function NotificationBell() {
  const { menus, handover, standIn } = useMenu("/notifications");
  const unread = useQuery(api.notifications.getUnreadCount, {});
  if (menus) return <menus.NotificationDropdown handover={handover} />;
  return (
    <BellButton
      {...standIn}
      aria-haspopup="dialog"
      count={unread?.count ?? 0}
      capped={unread?.capped ?? false}
    />
  );
}

/**
 * The header's account menu. The button shows at once; the menu is downloaded
 * after it.
 *
 * @param props - What the account menu needs
 * @returns The account button or menu
 */
export function AccountMenu(props: Omit<UserDropdownProps, "handover">) {
  const { menus, handover, standIn } = useMenu("/account");
  // As the loaded menu does: a sheet on a phone, a dropdown from `md`.
  const isPhone = useMediaQuery("(max-width: 767px)");
  if (menus) return <menus.UserDropdown {...props} handover={handover} />;
  const { userData, isLoadingProfile, isVerified, kycStatus } = props;
  return (
    <AccountTrigger
      {...standIn}
      aria-haspopup={isPhone ? "dialog" : "menu"}
      disabled={isLoadingProfile}
      userData={userData}
      isLoadingProfile={isLoadingProfile}
      isVerified={isVerified}
      kycStatus={kycStatus}
    />
  );
}

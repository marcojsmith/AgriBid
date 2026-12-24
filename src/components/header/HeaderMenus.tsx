import { useEffect, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { useLocation, useNavigate } from "react-router-dom";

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
 * remembers a tap and keyboard focus until it arrives, and, when it cannot be
 * loaded, sends a tap to the matching page instead. Going to a page unmounts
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
  // The page the trigger was tapped on. A tap does not outlive its page.
  const [tapped, setTapped] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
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
  }, [menus]);

  useEffect(() => {
    if (failed && waiting) void navigate(fallback);
  }, [failed, waiting, navigate, fallback]);

  const handover: MenuHandover = { open: waiting, focus: focused };
  return {
    menus,
    handover,
    standIn: {
      ref: trigger,
      "aria-expanded": false,
      "aria-busy": waiting && !failed,
      onClick: () => {
        if (failed) void navigate(fallback);
        else setTapped(path);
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
  if (menus) return <menus.UserDropdown {...props} handover={handover} />;
  const { userData, isLoadingProfile, isVerified, kycStatus } = props;
  return (
    <AccountTrigger
      {...standIn}
      aria-haspopup="menu"
      disabled={isLoadingProfile}
      userData={userData}
      isLoadingProfile={isLoadingProfile}
      isVerified={isVerified}
      kycStatus={kycStatus}
    />
  );
}

import { useEffect, useState, type RefObject } from "react";

/** What happened to the stand-in trigger while its menu was loading. */
export interface MenuHandover {
  /** It was tapped, so the menu must open. */
  open: boolean;
  /** It had keyboard focus. */
  focus: boolean;
}

/**
 * Carries a tap and keyboard focus from the stand-in trigger over to the
 * loaded menu. The trigger is focused before the menu opens, so closing the
 * menu returns focus to it.
 *
 * @param trigger - The loaded menu's trigger
 * @param handover - What to carry over, if this menu replaced a stand-in
 * @param open - Opens the menu
 */
export function useMenuHandover(
  trigger: RefObject<HTMLButtonElement | null>,
  handover: MenuHandover | undefined,
  open: () => void
): void {
  // Read once, at mount.
  const [first] = useState(() => ({ handover, open }));
  useEffect(() => {
    if (!first.handover) return;
    if (first.handover.focus || first.handover.open) trigger.current?.focus();
    if (!first.handover.open) return;
    const timer = setTimeout(first.open);
    return () => {
      clearTimeout(timer);
    };
  }, [first, trigger]);
}

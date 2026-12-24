import type * as Menus from "./menus";

let pending: Promise<typeof Menus> | undefined;

/**
 * Loads the header's menu panels, which are not part of the first download.
 * The same promise is returned until a load fails.
 *
 * @returns The menu module
 */
export function loadMenus(): Promise<typeof Menus> {
  pending ??= import("./menus").catch((error: unknown) => {
    pending = undefined;
    throw error;
  });
  return pending;
}

import { vi } from "vitest";

/**
 * Keeps a closing sheet on screen. jsdom runs no animations, so Radix would
 * remove a sheet the moment it closes; in a browser it stays while it slides
 * out. This reports an exit animation that never ends.
 *
 * @returns The spy, to restore after the test
 */
export function holdClosingSheets() {
  const real = window.getComputedStyle.bind(window);
  return vi
    .spyOn(window, "getComputedStyle")
    .mockImplementation((element, pseudo) => {
      const styles = real(element, pseudo);
      Object.defineProperty(styles, "animationName", {
        configurable: true,
        get: () =>
          element.getAttribute("data-state") === "closed" ? "exit" : "enter",
      });
      return styles;
    });
}

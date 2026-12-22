import axe from "axe-core";
import { expect } from "vitest";

/**
 * Rules that cannot apply in jsdom. Nothing is switched off to make a page
 * pass.
 *
 * - `color-contrast`: jsdom does no layout or cascade, so axe cannot compute
 *   colours. Contrast is checked against the theme tokens instead.
 */
const JSDOM_UNSUPPORTED = { "color-contrast": { enabled: false } };

/**
 * Fails if axe finds a violation anywhere in the document, including portaled
 * dialogs and sheets.
 *
 * A page rendered without the app layout has no `main` landmark, which the
 * layout adds in the app; pass `page` so the rendered container stands in for
 * it. Leave it off for the layout's own parts (header, footer, admin shell).
 *
 * @param options - How to check
 * @param options.page - The render is a page without the app layout
 */
export async function expectNoA11yViolations(
  options: { page?: boolean } = {}
): Promise<void> {
  // index.html supplies both of these in the app.
  document.documentElement.lang = "en";
  if (!document.title) document.title = "AgriBid";

  // `unmount()` leaves its empty container behind, so take one with content.
  const container = Array.from(document.body.children).find(
    (el) => el.childElementCount > 0
  );
  const standIn =
    options.page === true &&
    container !== undefined &&
    document.querySelector("main, [role='main']") === null
      ? container
      : null;
  standIn?.setAttribute("role", "main");
  try {
    const { violations } = await axe.run(document, {
      rules: JSDOM_UNSUPPORTED,
      resultTypes: ["violations"],
    });
    expect(
      violations.map(
        (v) =>
          `${v.id}: ${v.help} -> ${v.nodes
            .slice(0, 4)
            .map((n) => n.html.slice(0, 160))
            .join(" | ")}`
      )
    ).toEqual([]);
  } finally {
    standIn?.removeAttribute("role");
  }
}

/** Ids that tie a `CountTabs` tab to its panel. */

/**
 * The id of a tab, for `aria-labelledby` on its panel.
 *
 * @param idPrefix - The tab list's prefix
 * @param value - The tab
 * @returns The id
 */
export function countTabId(idPrefix: string, value: string): string {
  return `${idPrefix}-tab-${value}`;
}

/**
 * The id of a tab's panel.
 *
 * @param idPrefix - The tab list's prefix
 * @param value - The tab
 * @returns The id
 */
export function countPanelId(idPrefix: string, value: string): string {
  return `${idPrefix}-panel-${value}`;
}

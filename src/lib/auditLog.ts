/** A short label for display plus the full value when the label is shortened. */
export interface AuditLabel {
  /** What to show. */
  text: string;
  /** The complete value, set when it differs from `text`. */
  full?: string;
}

/** The signed-in admin, as far as the client knows. */
export interface AuditCurrentAdmin {
  _id?: string;
  userId?: string;
  name?: string;
}

/** Longest id shown whole. */
const MAX_ID_LENGTH = 14;

/** Words kept in capitals when an action or type is shown as a sentence. */
const ACRONYMS: ReadonlySet<string> = new Set([
  "eft",
  "faq",
  "id",
  "kyc",
  "pii",
  "seo",
  "url",
  "vat",
]);

/** Admin ids the backend writes for non-user actions. */
const SYSTEM_ADMINS: ReadonlyMap<string, string> = new Map([
  ["SYSTEM", "System"],
  ["UNAUTHENTICATED", "Not signed in"],
]);

/**
 * Show a stored action or type name in one sentence case, whatever its stored
 * style (`UPDATE_SETTING`, `weekly_reset`, `auction-early-closure`). Display
 * only: the stored value is not changed.
 *
 * @param raw - The stored action or target type
 * @returns For example "Update setting" or "Weekly reset"
 */
export function humaniseAuditText(raw: string): string {
  const words = raw
    .trim()
    .split(/[\s_-]+/)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());
  return words
    .map((word, index) => {
      if (ACRONYMS.has(word)) return word.toUpperCase();
      return index === 0
        ? `${word.charAt(0).toUpperCase()}${word.slice(1)}`
        : word;
    })
    .join(" ");
}

/**
 * Shorten a long id to its start and end, keeping the whole id in `full`.
 *
 * @param id - A raw document or user id
 * @returns The label, with `full` set when it was shortened
 */
export function shortenAuditId(id: string): AuditLabel {
  if (id.length <= MAX_ID_LENGTH) return { text: id };
  return { text: `${id.slice(0, 8)}…${id.slice(-4)}`, full: id };
}

/**
 * Name the admin who acted. The signed-in admin shows by name; the backend's
 * placeholder ids read as words; any other id is shortened.
 *
 * @param adminId - The stored admin id
 * @param currentAdmin - The signed-in admin, when known
 * @returns The label to show
 */
export function formatAuditAdmin(
  adminId: string,
  currentAdmin?: AuditCurrentAdmin | null
): AuditLabel {
  const system = SYSTEM_ADMINS.get(adminId);
  if (system !== undefined) return { text: system };
  const name = currentAdmin?.name?.trim();
  if (
    (currentAdmin?.userId === adminId || currentAdmin?._id === adminId) &&
    name
  ) {
    return { text: name, full: adminId };
  }
  return shortenAuditId(adminId);
}

/** What an audit row acted on. */
export interface AuditTarget {
  /** The kind of record in sentence case, or null. */
  type: string | null;
  /** The record id, or null when the row has none. */
  id: AuditLabel | null;
}

/**
 * Describe an audit row's target. A row with no id and no meaningful type
 * (the `database:` rows from system jobs) has no target.
 *
 * @param targetType - The stored target type
 * @param targetId - The stored target id
 * @returns The target, or null when there is nothing worth showing
 */
export function formatAuditTarget(
  targetType?: string | null,
  targetId?: string | null
): AuditTarget | null {
  const type = targetType?.trim() ?? "";
  const id = targetId?.trim() ?? "";
  const isGenericType = type === "" || type.toLowerCase() === "database";
  if (id === "" && isGenericType) return null;
  return {
    type: type === "" ? null : humaniseAuditText(type),
    id: id === "" ? null : shortenAuditId(id),
  };
}

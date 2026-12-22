import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** How long a row that has just moved ignores a Bid tap. */
export const MOVED_TAP_GUARD_MS = 700;

/**
 * Keeps a live-sorted list from moving under the buyer's finger. While locked,
 * the rows keep the order on screen (new rows go last, gone rows drop out);
 * unlocked, they follow the given order. A row whose place changed is
 * reported as moved for {@link MOVED_TAP_GUARD_MS}, so a tap aimed at
 * whatever was there before can be ignored.
 *
 * @param sorted - The rows in the order they should be in
 * @param locked - The buyer is touching, focused in or confirming from the list
 * @returns The rows to render and the just-moved check
 */
export function useStableOrder<Row extends { _id: string }>(
  sorted: readonly Row[],
  locked: boolean
): { rows: Row[]; movedRecently: (id: string) => boolean } {
  const [order, setOrder] = useState(() => sorted.map((row) => row._id));
  const byId = new Map(sorted.map((row) => [row._id, row]));
  const kept = locked ? order.filter((id) => byId.has(id)) : [];
  const next = [
    ...kept,
    ...sorted.map((row) => row._id).filter((id) => !kept.includes(id)),
  ];
  // Adjusting state during render: React re-renders before anything paints.
  if (next.join() !== order.join()) setOrder(next);

  const shown = useRef(order);
  const movedAt = useRef(new Map<string, number>());
  const orderKey = next.join();
  // Before any event can reach the moved row.
  useLayoutEffect(() => {
    const ids = orderKey.split(",");
    ids.forEach((id, index) => {
      const before = shown.current.indexOf(id);
      if (before !== -1 && before !== index) {
        movedAt.current.set(id, Date.now());
      }
    });
    shown.current = ids;
  }, [orderKey]);

  const movedRecently = useCallback((id: string) => {
    const at = movedAt.current.get(id);
    return at !== undefined && Date.now() - at < MOVED_TAP_GUARD_MS;
  }, []);

  return {
    rows: next.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    }),
    movedRecently,
  };
}

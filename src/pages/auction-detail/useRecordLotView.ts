import { useEffect } from "react";
import type { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import type { ReactMutation } from "convex/react";

import { getViewSessionId } from "@/lib/viewSession";

/**
 * Records one view per page view.
 *
 * @param lotId - The lot id from the URL
 * @param recordLotView - The view counter mutation
 */
export function useRecordLotView(
  lotId: Id<"lots"> | undefined,
  recordLotView: ReactMutation<typeof api.engagement.recordLotView>
) {
  // One view per page view: the server dedupes repeats within the hour.
  useEffect(() => {
    if (!lotId) return;
    void recordLotView({ lotId, sessionId: getViewSessionId() }).catch(() => {
      // A view is a counter; never bother the visitor if it fails.
    });
  }, [lotId, recordLotView]);
}

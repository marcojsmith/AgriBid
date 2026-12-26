import type { ComponentProps } from "react";
import type { Id } from "convex/_generated/dataModel";

import { SectionHeader } from "@/components/ds/SectionHeader";
import { HomeLotGrid } from "@/components/home/HomeLotGrid";

/**
 * The strip of other lots in the same sale.
 *
 * @param props - Component props
 * @param props.lots - The cards to show
 * @param props.watchedIds - Ids of the lots the viewer watches
 * @param props.loadingIds - Ids whose watch state is loading
 * @param props.onToggleWatch - Adds or removes a watch
 * @param props.now - The current time
 * @returns The section
 */
export function LotMoreInSale({
  lots,
  watchedIds,
  loadingIds,
  onToggleWatch,
  now,
}: {
  lots: ComponentProps<typeof HomeLotGrid>["lots"];
  watchedIds: Set<string>;
  loadingIds?: ReadonlySet<string>;
  onToggleWatch: (lotId: Id<"lots">) => void;
  now: number;
}) {
  return (
    <section aria-label="More in this sale" className="mt-10">
      <SectionHeader title="More in this sale" className="mb-3" />
      <HomeLotGrid
        layout="strip"
        lots={lots}
        watchedIds={watchedIds}
        loadingIds={loadingIds}
        onToggleWatch={(targetId) => {
          onToggleWatch(targetId as Id<"lots">);
        }}
        showCloses={false}
        now={now}
      />
    </section>
  );
}

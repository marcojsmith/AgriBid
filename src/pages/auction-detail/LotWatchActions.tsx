import { toast } from "sonner";

import { ShareButton } from "@/components/ds/ShareButton";
import { WatchButton } from "@/components/ds/WatchButton";
import { lotShareText } from "@/lib/lotPage";
import type { ShareResult } from "@/lib/share";

import type { LotDetail } from "./types";

/**
 * The watch and share buttons laid over the gallery.
 *
 * @param props - Component props
 * @param props.lot - The lot
 * @param props.title - The lot's display title
 * @param props.watching - The viewer watches this lot
 * @param props.onToggle - Adds or removes the watch
 * @param props.busy - Sign-in is still loading, so the heart cannot be used
 * @param props.closesAt - When bidding closes, if known
 * @param props.now - The current time
 * @param props.url - The link to share
 * @returns The two buttons
 */
export function LotWatchActions({
  lot,
  title,
  watching,
  onToggle,
  busy,
  closesAt,
  now,
  url,
}: {
  lot: LotDetail;
  title: string;
  watching: boolean;
  onToggle: () => void;
  busy: boolean;
  closesAt: number | undefined;
  now: number;
  url: string;
}) {
  const handleShare = (result: ShareResult) => {
    if (result === "copied") toast.success("Link copied");
    else if (result === "failed") toast.error("Couldn't share this link");
  };

  return (
    <>
      <WatchButton
        watching={watching}
        subject={`lot ${String(lot.lotNumber ?? "")}, ${title}`.replace(
          "lot , ",
          "this lot, "
        )}
        onToggle={onToggle}
        busy={busy}
      />
      <ShareButton
        title={title}
        text={lotShareText({
          title,
          closesAt,
          now,
        })}
        url={url}
        onResult={handleShare}
        variant="overlay"
      />
    </>
  );
}

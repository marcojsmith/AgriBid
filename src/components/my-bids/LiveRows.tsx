import { useEffect, useRef, useState, type PointerEvent } from "react";

import { useStableOrder } from "@/hooks/useStableOrder";
import { sortLiveRows } from "@/lib/myBids";

import { BidRow } from "./BidRow";
import type { MyBidRow } from "./types";

/** How long after a finger or button lifts the order stays put. */
const RELEASE_MS = 500;

interface LiveRowsProps {
  rows: readonly MyBidRow[];
  now: number;
  vatRatePct: number | undefined;
  canBid: boolean;
  /** Called after an accepted bid, with the control to return focus to. */
  onBidPlaced: (returnTo: HTMLElement | null) => void;
}

/**
 * The open lots of the Bidding tab, outbid first. The order holds still while
 * the buyer is touching the list, has focus in it or has a confirm sheet open,
 * so a row never slides under a tap.
 *
 * @param props - Component props
 * @param props.rows - The open rows
 * @param props.now - Current time (ms)
 * @param props.vatRatePct - VAT rate in percent
 * @param props.canBid - Whether the buyer may bid
 * @param props.onBidPlaced - Called after an accepted bid
 * @returns The rows
 */
export function LiveRows({
  rows,
  now,
  vatRatePct,
  canBid,
  onBidPlaced,
}: LiveRowsProps) {
  const list = useRef<HTMLDivElement>(null);
  const release = useRef<number | undefined>(undefined);
  const [touching, setTouching] = useState(false);
  const [focused, setFocused] = useState(false);
  const [sheets, setSheets] = useState<readonly string[]>([]);
  const ordered = useStableOrder(
    sortLiveRows(rows, now),
    touching || focused || sheets.length > 0
  );

  // A focused row that leaves the list sends no blur event.
  useEffect(() => {
    if (focused && !list.current?.contains(document.activeElement)) {
      setFocused(false);
    }
  }, [focused, rows]);
  useEffect(
    () => () => {
      window.clearTimeout(release.current);
    },
    []
  );

  const hold = () => {
    window.clearTimeout(release.current);
    setTouching(true);
  };
  const letGo = () => {
    window.clearTimeout(release.current);
    release.current = window.setTimeout(() => {
      setTouching(false);
    }, RELEASE_MS);
  };
  // A finger is followed by the touch events: scrolling cancels its pointer
  // while it is still on the screen.
  const letGoPointer = (event: PointerEvent) => {
    if (event.pointerType !== "touch") letGo();
  };
  const setSheet = (id: string, open: boolean) => {
    setSheets((current) => {
      const others = current.filter((other) => other !== id);
      return open ? [...others, id] : others;
    });
  };

  return (
    <div
      ref={list}
      onPointerDown={hold}
      onPointerUp={letGoPointer}
      onPointerCancel={letGoPointer}
      onPointerLeave={letGoPointer}
      onTouchStart={hold}
      onTouchEnd={letGo}
      onTouchCancel={letGo}
      onFocus={(event) => {
        // The confirm sheet is a portal: its events arrive here too.
        if (event.currentTarget.contains(event.target)) setFocused(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false);
        }
      }}
    >
      {ordered.rows.map((row) => (
        <BidRow
          key={row._id}
          row={row}
          vatRatePct={vatRatePct}
          canBid={canBid}
          onBidPlaced={onBidPlaced}
          onSheetChange={setSheet}
          justMoved={ordered.movedRecently}
        />
      ))}
    </div>
  );
}

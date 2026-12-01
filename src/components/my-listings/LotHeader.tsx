import type { ReactNode } from "react";

import { PhotoFrame } from "@/components/ds/PhotoFrame";

interface LotHeaderProps {
  title: string;
  /** The sale, under the title. */
  sub?: string;
  photo: string | null;
  /** The pill under the sub-line (Reserve not met, Sold). */
  pill: ReactNode;
}

/**
 * The lot block at the top of the seller's lot pages (Review top bid, Sale
 * details): a 96px photo beside the title, the sale and a pill, with a rule
 * below.
 *
 * @param props - Component props
 * @param props.title - The lot title
 * @param props.sub - The sale
 * @param props.photo - First photo URL
 * @param props.pill - The pill
 * @returns The block
 */
export function LotHeader({ title, sub, photo, pill }: LotHeaderProps) {
  return (
    <div className="mt-4 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 border-b border-border pb-4">
      <PhotoFrame src={photo} alt="" ratio="4:3" />
      <div className="min-w-0 space-y-1">
        <p className="font-display text-lead leading-tight font-semibold">
          {title}
        </p>
        {sub ? <p className="text-sm text-muted-foreground">{sub}</p> : null}
        {pill}
      </div>
    </div>
  );
}

import type { ReactNode } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  type LucideIcon,
} from "lucide-react";

import { SoftPill, type PillTone } from "@/components/ds/SoftPill";

/** Which badge a My bids row wears. */
export type RowBadgeKind =
  | "outbid"
  | "leading"
  | "extended"
  | "consideration"
  | "won"
  | "lost"
  | "not-sold";

/**
 * The tone and icon of a badge kind.
 *
 * @param kind - The badge kind
 * @returns Tone and icon
 */
function configOf(kind: RowBadgeKind): { tone: PillTone; Icon: LucideIcon } {
  switch (kind) {
    case "outbid":
      return { tone: "warn", Icon: AlertTriangle };
    case "leading":
    case "won":
      return { tone: "ok", Icon: CheckCircle2 };
    case "extended":
      return { tone: "urgent", Icon: Clock };
    case "consideration":
      return { tone: "outline", Icon: Clock };
    case "lost":
    case "not-sold":
      return { tone: "passed", Icon: Info };
  }
}

interface RowBadgeProps {
  kind: RowBadgeKind;
  children: ReactNode;
}

/**
 * The soft pill at the top of a My bids row: the buyer's position on a lot
 * (Outbid, Leading, Extended), what is happening to it (Under consideration)
 * or how it ended (Won, Paid, Lost, Not sold). A `SoftPill` with the My bids
 * kinds mapped to tones and icons.
 *
 * @param props - Component props
 * @param props.kind - Chooses the colour and icon
 * @param props.children - The label
 * @returns The pill
 */
export function RowBadge({ kind, children }: RowBadgeProps) {
  const { tone, Icon } = configOf(kind);
  return (
    <SoftPill tone={tone} icon={Icon} data-slot="row-badge" data-kind={kind}>
      {children}
    </SoftPill>
  );
}

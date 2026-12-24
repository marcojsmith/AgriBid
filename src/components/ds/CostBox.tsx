import { formatRand } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { INLINE_TAP_TARGET } from "@/lib/tapTarget";
import {
  DEFAULT_VAT_RATE_PCT,
  calculateBuyerTotal,
  premiumFromRate,
} from "@/lib/vat";

interface CostBoxProps {
  /** The bid to work out, in rand. Default 400 000. */
  bid?: number;
  /** Buyer's premium as a percentage (12 = 12%). Default 12. */
  premiumPct?: number;
  /** Fixed buyer fees in rand, charged before VAT. Default 0. */
  fixedFees?: number;
  /** VAT rate as a percentage. Default 15. */
  vatRatePct?: number;
  /** Names the lot the example is for, shown as "e.g. {example}". */
  example?: string;
  /** Use the light-on-green colours of the dark band. */
  onDark?: boolean;
  /** Where "Fees & rules" goes. Ignored when `onFeesClick` is set. */
  feesHref?: string;
  /** Opens the Fees & rules sheet instead of linking. */
  onFeesClick?: () => void;
  className?: string;
}

const pct = (n: number): string => String(Number(n.toFixed(2)));

const BOX = "flex flex-col gap-px rounded-md border px-3 py-2.5";

/** As wide as a digit, and holds no figure. */
const DIGIT = "\u2007";

/**
 * The worked total: "Bid R 400 000 → pay R 455 200", then the rule in plain
 * words and a "Fees & rules" link. The figure comes from `calculateBuyerTotal`
 * in `src/lib/vat.ts`, the single source of the maths: VAT is charged on the
 * premium only, never on the bid, for every seller (ADR 0017).
 *
 * @param props - Component props
 * @param props.bid - The bid to work out
 * @param props.premiumPct - Buyer's premium percentage
 * @param props.fixedFees - Fixed buyer fees in rand, before VAT
 * @param props.vatRatePct - VAT percentage
 * @param props.example - Names the example lot
 * @param props.onDark - Colours for the dark green band
 * @param props.feesHref - Link target for "Fees & rules"
 * @param props.onFeesClick - Opens the Fees & rules sheet
 * @param props.className - Extra classes merged onto the root element
 * @returns The cost box
 */
export function CostBox({
  bid = 400_000,
  premiumPct = 12,
  fixedFees = 0,
  vatRatePct = DEFAULT_VAT_RATE_PCT,
  example,
  onDark = false,
  feesHref,
  onFeesClick,
  className,
}: CostBoxProps) {
  const { bid: shownBid, total } = calculateBuyerTotal({
    bid,
    premium: premiumFromRate(bid, premiumPct / 100) + fixedFees,
    vatRatePct,
  });
  const rule = `${pct(premiumPct)}% premium + ${pct(vatRatePct)}% VAT on the premium`;
  const linkClass = cn(
    "underline underline-offset-2",
    onDark ? "text-hero-foreground" : "text-foreground",
    INLINE_TAP_TARGET
  );
  const secondary = onDark ? "text-hero-muted" : "text-muted-foreground";

  return (
    <div
      data-slot="cost-box"
      className={cn(
        BOX,
        onDark ? "border-hero-muted/40" : "border-border",
        className
      )}
    >
      {example ? (
        <span className={cn("text-sm", secondary)}>e.g. {example}</span>
      ) : null}
      <b className="num text-base font-bold">
        Bid {formatRand(shownBid)} → pay {formatRand(total)}
      </b>
      <span className={cn("text-sm", secondary)}>
        {rule} ·{" "}
        {onFeesClick ? (
          <button type="button" className={linkClass} onClick={onFeesClick}>
            Fees &amp; rules
          </button>
        ) : feesHref ? (
          <a href={feesHref} className={linkClass}>
            Fees &amp; rules
          </a>
        ) : (
          <span>Fees &amp; rules</span>
        )}
      </span>
    </div>
  );
}

/**
 * Keeps a cost box's place, at its height, until there is something true to put
 * in it. Invisible, and it holds no figure.
 *
 * @param props - Component props
 * @param props.className - Extra classes merged onto the root element
 * @returns The empty space
 */
export function CostBoxSpace({ className }: { className?: string }) {
  const two = DIGIT.repeat(2);
  const amount = DIGIT.repeat(7);
  return (
    <div
      data-slot="cost-box-space"
      aria-hidden="true"
      className={cn(BOX, "invisible", className)}
    >
      <span className="text-sm">e.g.</span>
      <b className="num text-base font-bold">
        Bid R {amount} → pay R {amount}
      </b>
      <span className="text-sm">
        {two}% premium + {two}% VAT on the premium · Fees &amp; rules
      </span>
    </div>
  );
}

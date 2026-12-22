import { Link } from "react-router-dom";

import { cn } from "@/lib/utils";

interface SellerLineProps {
  /** The WhatsApp link that starts a valuation chat; `/sell` without one. */
  whatsappHref?: string;
  className?: string;
}

const LINK =
  "inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline underline-offset-2";

/**
 * One quiet line for sellers, under what buyers came for: "Selling a machine?
 * Get a free valuation". It opens WhatsApp when a number is set, else it reads
 * "Sell equipment" and goes to `/sell`, which asks for sign-in.
 *
 * @param props - Component props
 * @param props.whatsappHref - The WhatsApp link, when a number is set
 * @param props.className - Extra classes merged onto the line
 * @returns The line
 */
export function SellerLine({ whatsappHref, className }: SellerLineProps) {
  return (
    <p
      data-slot="seller-line"
      className={cn("flex flex-wrap items-center gap-x-1.5", className)}
    >
      <b>Selling a machine?</b>
      {whatsappHref ? (
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK}
        >
          Get a free valuation
        </a>
      ) : (
        <Link to="/sell" className={LINK}>
          Sell equipment
        </Link>
      )}
    </p>
  );
}

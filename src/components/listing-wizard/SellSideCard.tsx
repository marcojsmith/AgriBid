import { Link } from "react-router-dom";
import { Check, ChevronRight } from "lucide-react";

import { SELLER_TYPE_LABELS } from "@/lib/lotSpecs";
import {
  SELL_STEPS,
  placeOf,
  type CollectionAddress,
  type SellStep,
  type SellerReadiness,
} from "@/lib/sellForm";
import { cn } from "@/lib/utils";

interface SellSideCardProps {
  step: SellStep;
  /** Which steps are complete, by step number. */
  complete: Record<SellStep, boolean>;
  /** "3 of 8 photos" under Photos. */
  photoLine: string;
  readiness: SellerReadiness | undefined;
  address: CollectionAddress | null;
  /** Account → Seller details, coming back to this listing. */
  accountHref: string;
}

/**
 * Desktop side card of the Sell wizard: the four steps (done, current, to do)
 * and who is selling ("Selling as") with "Change in Account".
 *
 * @param props - Component props
 * @param props.step - The current step
 * @param props.complete - Which steps are complete
 * @param props.photoLine - The photo count line
 * @param props.readiness - Seller type, VAT and public name
 * @param props.address - The lot's address
 * @param props.accountHref - The Account link
 * @returns The card
 */
export function SellSideCard({
  step,
  complete,
  photoLine,
  readiness,
  address,
  accountHref,
}: SellSideCardProps) {
  const details = [
    readiness?.sellerType ? SELLER_TYPE_LABELS[readiness.sellerType] : null,
    readiness?.vatRegistered === true
      ? "VAT registered"
      : readiness?.vatRegistered === false
        ? "Not VAT registered"
        : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <div className="max-w-[360px] rounded-md border border-border bg-card px-[18px] py-4">
      <p className="m-0 text-sm text-muted-foreground">Your listing</p>
      <ol className="mt-2 mb-3.5 grid list-none gap-3 p-0">
        {SELL_STEPS.map((name, i) => {
          const n = (i + 1) as SellStep;
          const current = n === step;
          const done = !current && complete[n];
          return (
            <li
              key={name}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex items-start gap-2.5 text-base",
                current
                  ? "font-semibold text-foreground"
                  : "text-muted-foreground"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "inline-flex size-[26px] shrink-0 items-center justify-center rounded-full border-[1.5px] text-[13px] font-semibold",
                  current &&
                    "border-primary bg-primary text-primary-foreground",
                  done && "border-transparent bg-ok-soft text-ok-fg",
                  !current && !done && "border-border"
                )}
              >
                {done ? <Check className="size-3.5" /> : n}
              </span>
              <span>
                {name}
                {done ? <span className="sr-only"> (done)</span> : null}
                {n === 1 ? (
                  <small
                    className={cn(
                      "block text-sm",
                      current ? "font-semibold" : "font-normal"
                    )}
                  >
                    {photoLine}
                  </small>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="border-t border-border pt-3">
        <p className="m-0 text-sm text-muted-foreground">Selling as</p>
        <p className="mt-1 mb-0 text-[15px] leading-normal">
          {readiness?.sellingAs ? (
            <b className="block font-semibold">{readiness.sellingAs}</b>
          ) : null}
          {details === "" ? "Seller details not set" : details}
          {address ? <span className="block">{placeOf(address)}</span> : null}
        </p>
        <Link
          to={accountHref}
          className="mt-1 inline-flex min-h-11 items-center gap-0.5 text-[15px] font-semibold"
        >
          Change in Account
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
    </div>
  );
}

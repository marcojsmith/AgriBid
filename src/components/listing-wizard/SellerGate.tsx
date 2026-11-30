import { Link } from "react-router-dom";
import { Check, FileText, IdCard } from "lucide-react";

import { Button } from "@/components/ui/button";
import { registerPath } from "@/lib/registrationCopy";
import { sellerDetailsPath, type SellerReadiness } from "@/lib/sellForm";
import { cn } from "@/lib/utils";

/** The gate rows, in the server's order: ID check first. */
const ROWS = [
  {
    key: "idVerified",
    title: "ID check",
    sub: "Your ID or passport",
    todo: "Not done",
    Icon: IdCard,
  },
  {
    key: "sellerType",
    title: "Seller type",
    sub: "Private, farming business or dealer",
    todo: "Not set",
    Icon: FileText,
  },
  {
    key: "vatRegistered",
    title: "VAT",
    sub: "Registered or not",
    todo: "Not set",
    Icon: FileText,
  },
] as const;

interface SellerGateProps {
  readiness: SellerReadiness;
  /** This listing's Sell URL, to come straight back to. */
  callbackUrl: string;
}

/**
 * "Before you send": what must be done before a lot can be sent for approval
 * (drafts need none of it). The ID check comes first and opens the existing
 * registration flow; then seller type and VAT open Account → Seller details.
 * Both come straight back to this listing.
 *
 * @param props - Component props
 * @param props.readiness - What is missing (`sell.getMySellerReadiness`)
 * @param props.callbackUrl - This listing's Sell URL
 * @returns The gate
 */
export function SellerGate({ readiness, callbackUrl }: SellerGateProps) {
  const needsId = readiness.missing.includes("idVerified");
  const href = needsId
    ? registerPath("", { callbackUrl })
    : sellerDetailsPath(callbackUrl);

  return (
    <section aria-labelledby="gate-title" className="mt-6">
      <h2
        id="gate-title"
        className="mt-0 mb-1 font-display text-xl font-semibold"
      >
        Before you send
      </h2>
      <p className="mt-0 mb-3 text-[15px] text-muted-foreground">
        We ask once. You can change them any time in Account.
      </p>
      <ul className="m-0 mb-3.5 list-none border-t border-border p-0">
        {ROWS.map(({ key, title, sub, todo, Icon }) => {
          const done = !readiness.missing.includes(key);
          return (
            <li
              key={key}
              className="flex items-center gap-3 border-b border-border py-3"
            >
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
              >
                <Icon className="size-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <b className="block text-base font-semibold">{title}</b>
                <small className="block text-sm text-muted-foreground">
                  {sub}
                </small>
              </span>
              <span
                className={cn(
                  "inline-flex items-center gap-1 text-sm font-semibold",
                  done ? "text-ok-fg" : "text-warn-fg"
                )}
              >
                {done ? <Check aria-hidden="true" className="size-4" /> : null}
                {done ? "Done" : todo}
              </span>
            </li>
          );
        })}
      </ul>
      <Button asChild className="w-full text-[15px] font-semibold">
        <Link to={href}>
          {needsId ? "Check your ID" : "Add seller details"}
        </Link>
      </Button>
      <p className="mt-3.5 mb-0 text-center text-[15px] text-muted-foreground">
        Then you come straight back here.
      </p>
    </section>
  );
}

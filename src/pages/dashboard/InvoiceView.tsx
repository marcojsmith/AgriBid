import type { ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";

import { BackLink } from "@/components/ds/LotNav";
import { InvoiceDocument } from "@/components/invoices/InvoiceDocument";
import { Skeleton } from "@/components/ui/skeleton";
import { INVOICE_DETAILS_PATH, invoicePath } from "@/lib/invoices";
import { LISTINGS_PATH } from "@/lib/myListings";

/** The Won tab, where a buyer's invoices are listed. */
const WON_PATH = "/dashboard/bids?tab=won";

/**
 * One of the signed-in user's tax invoices or credit notes
 * (`/dashboard/invoices/:documentId`, ADR 0068), printable through the
 * browser. A document addressed to someone else reads as not found.
 *
 * @returns The page
 */
export default function InvoiceView() {
  const { documentId } = useParams<{ documentId: string }>();
  const { pathname } = useLocation();
  const doc = useQuery(
    api.invoices.getMyDocument,
    documentId ? { documentId } : "skip"
  );

  const seller = doc?.role === "seller";
  const back = (
    <BackLink
      to={doc && seller ? `${LISTINGS_PATH}/${doc.lotId}/sale` : WON_PATH}
      className="print:hidden"
    >
      {seller ? "Sale details" : "My bids"}
    </BackLink>
  );

  let body: ReactNode;
  if (doc === undefined) {
    body = (
      <div role="status" aria-label="Loading" className="mt-4 space-y-3">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  } else if (doc === null) {
    body = (
      <p className="mt-4 text-body">We couldn&apos;t find this invoice.</p>
    );
  } else {
    body = (
      <InvoiceDocument
        doc={doc}
        linkTo={invoicePath}
        footer={
          <Link
            to={INVOICE_DETAILS_PATH}
            state={{ back: pathname }}
            className="mt-2 inline-flex min-h-11 items-center text-body font-semibold text-primary underline underline-offset-4"
          >
            Change your invoice details
          </Link>
        }
      />
    );
  }

  return (
    <div className="mx-auto max-w-form print:max-w-none">
      {back}
      {body}
    </div>
  );
}

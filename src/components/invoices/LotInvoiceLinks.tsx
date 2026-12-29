import { Link, useLocation } from "react-router-dom";
import { useQuery } from "convex/react";
import { FileText } from "lucide-react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  documentTitle,
  invoicePath,
  INVOICE_DETAILS_PATH,
  userHoldText,
  type InvoiceSummaryData,
} from "@/lib/invoices";
import { cn } from "@/lib/utils";

/**
 * The link text of one document.
 *
 * @param doc - The document
 * @returns "Tax invoice INV-000123", noting a replaced one
 */
function linkText(doc: InvoiceSummaryData): string {
  const replaced = doc.status === "replaced" ? " (replaced)" : "";
  return `${documentTitle(doc.series)} ${doc.number}${replaced}`;
}

/**
 * The caller's tax invoices and credit notes for one lot, or why one is not
 * there yet. Nothing when the sale has none (demo, zero fee, older sales).
 *
 * @param props - Component props
 * @param props.lotId - The lot
 * @param props.variant - Underlined links, or full-width outline buttons
 * @returns The links
 */
export function LotInvoiceLinks({
  lotId,
  variant = "link",
}: {
  lotId: Id<"lots">;
  variant?: "link" | "button";
}) {
  const data = useQuery(api.invoices.getMyLotDocuments, { lotId });
  const { pathname, search } = useLocation();
  if (data === undefined) {
    return (
      <div role="status" aria-label="Loading invoices">
        <Skeleton className="h-11 w-full" />
      </div>
    );
  }
  if (data === null || (data.documents.length === 0 && !data.waiting)) {
    return null;
  }
  const button = variant === "button";
  const linkClass = cn(
    button
      ? "h-12 w-full"
      : "inline-flex min-h-11 items-center gap-2 text-body font-semibold text-primary underline underline-offset-4"
  );
  const fix = data.waiting ? userHoldText(data.waiting.reason) : null;
  return (
    <div
      data-slot="lot-invoice-links"
      className={cn(button ? "mt-2 space-y-2" : "flex flex-col items-start")}
    >
      {data.documents.map((doc) => {
        const link = (
          <Link to={invoicePath(doc.documentId)} className={linkClass}>
            <FileText aria-hidden="true" className="size-4" />
            {linkText(doc)}
          </Link>
        );
        return button ? (
          <Button key={doc.documentId} asChild variant="outline">
            {link}
          </Button>
        ) : (
          <div key={doc.documentId}>{link}</div>
        );
      })}
      {data.waiting ? (
        <>
          <p className="w-full rounded-md border border-border bg-muted px-3 py-3 text-center text-body font-semibold text-muted-foreground">
            Tax invoice not available yet
          </p>
          {fix ? (
            <div>
              <p className="text-sm">{fix}</p>
              <Link
                to={INVOICE_DETAILS_PATH}
                state={{ back: `${pathname}${search}` }}
                className="inline-flex min-h-11 items-center text-body font-semibold text-primary underline underline-offset-4"
              >
                Add your invoice details
              </Link>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

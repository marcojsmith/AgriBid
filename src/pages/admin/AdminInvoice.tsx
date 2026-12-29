import type { ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { CorrectMistake } from "@/components/admin/invoices/CorrectMistake";
import { BackLink } from "@/components/ds/LotNav";
import { InvoiceDocument } from "@/components/invoices/InvoiceDocument";
import { Skeleton } from "@/components/ui/skeleton";
import { ADMIN_INVOICES_PATH, adminInvoicePath } from "@/lib/invoices";

/**
 * Admin → Finance → one invoice or credit note
 * (`/admin/finance/invoices/:documentId`): the document as the recipient sees
 * it, and the ways to correct it.
 *
 * @returns The page
 */
export default function AdminInvoice() {
  const { documentId } = useParams<{ documentId: string }>();
  const doc = useQuery(
    api.admin.invoices.getDocument,
    documentId ? { documentId } : "skip"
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
      <InvoiceDocument key={doc.documentId} doc={doc} linkTo={adminInvoicePath}>
        <CorrectMistake doc={doc} />
      </InvoiceDocument>
    );
  }

  return (
    <AdminLayout title="Finance" compact>
      <div className="mx-auto max-w-form print:max-w-none">
        <BackLink to={ADMIN_INVOICES_PATH} className="print:hidden">
          Invoices
        </BackLink>
        {body}
      </div>
    </AdminLayout>
  );
}

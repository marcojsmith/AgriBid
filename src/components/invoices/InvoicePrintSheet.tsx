import { formatCurrency } from "@/lib/currency";
import { formatSastLongDay } from "@/lib/dates";
import {
  addressLine,
  documentTitle,
  footNote,
  lotLine,
  paidLine,
  type InvoiceData,
} from "@/lib/invoices";

/**
 * What a corrected or credited invoice says about itself on paper.
 *
 * @param doc - The document
 * @returns The lines
 */
function correctionNotes(doc: InvoiceData): string[] {
  return [
    ...(doc.replaces
      ? [
          `Replaces tax invoice ${doc.replaces.number} of ${formatSastLongDay(doc.replaces.issuedAt)}`,
        ]
      : []),
    ...(doc.replacedBy ? [`Replaced by ${doc.replacedBy.number}`] : []),
    ...doc.creditNotes.map((note) => `Credit note ${note.number} applies`),
  ];
}

/**
 * The A4 page that prints. Hidden on screen; the screen view is hidden in
 * print.
 *
 * @param props - Component props
 * @param props.doc - The document
 * @returns The sheet
 */
export function InvoicePrintSheet({ doc }: { doc: InvoiceData }) {
  const credit = doc.series === "credit_note";
  const { supplier, recipient } = doc;
  const vatHeading = `VAT ${String(doc.vatRatePct)}%`;
  const totals: [string, number][] = [
    [credit ? "Value reduced" : "Total excl. VAT", doc.amountExVat],
    [credit ? "VAT reduced" : "VAT", doc.vat],
  ];
  return (
    <div
      data-testid="invoice-print-sheet"
      className="hidden text-sm print:block"
    >
      <div className="flex items-start justify-between gap-4">
        <p className="font-display text-wordmark font-bold text-primary">
          AgriBid
        </p>
        <div className="text-right">
          <p className="font-display text-2xl font-semibold">
            {documentTitle(doc.series)}
          </p>
          <p className="num font-bold">{doc.number}</p>
          <p>Date of issue: {formatSastLongDay(doc.issuedAt)}</p>
          {correctionNotes(doc).map((note) => (
            <p key={note} className="font-semibold">
              {note}
            </p>
          ))}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-8 border-t-2 border-foreground pt-4">
        <div>
          <p className="text-meta font-bold uppercase">From (supplier)</p>
          <p className="font-bold break-words">{supplier.legalName}</p>
          <p className="break-words">{addressLine(supplier)}</p>
          <p>VAT No. {supplier.vatNumber}</p>
          {supplier.registrationNo ? (
            <p>Reg. No. {supplier.registrationNo}</p>
          ) : null}
        </div>
        <div>
          <p className="text-meta font-bold uppercase">To (recipient)</p>
          <p className="font-bold break-words">{recipient.name}</p>
          <p className="break-words">{addressLine(recipient)}</p>
          {recipient.vatNumber ? <p>VAT No. {recipient.vatNumber}</p> : null}
        </div>
      </div>
      <table className="mt-8 w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-border text-meta uppercase">
            <th className="py-2 pr-2">Description</th>
            <th className="py-2 pr-2 text-right">Qty</th>
            <th className="py-2 pr-2 text-right">Excl. VAT</th>
            <th className="py-2 pr-2 text-right">{vatHeading}</th>
            <th className="py-2 text-right">Incl. VAT</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-border align-top">
            <td className="py-2 pr-2">
              <p className="font-bold">{doc.description}</p>
              <p className="break-words">{lotLine(doc.lot)}</p>
              {doc.credits ? (
                <p>
                  Credits {doc.credits.number},{" "}
                  {formatSastLongDay(doc.credits.issuedAt)} ·{" "}
                  <span className="whitespace-nowrap">
                    {doc.paymentReference}
                  </span>
                </p>
              ) : null}
            </td>
            <td className="num py-2 pr-2 text-right">1</td>
            <td className="num py-2 pr-2 text-right whitespace-nowrap">
              {formatCurrency(doc.amountExVat)}
            </td>
            <td className="num py-2 pr-2 text-right whitespace-nowrap">
              {formatCurrency(doc.vat)}
            </td>
            <td className="num py-2 text-right whitespace-nowrap">
              {formatCurrency(doc.total)}
            </td>
          </tr>
        </tbody>
      </table>
      <dl className="mt-3 ml-auto w-80">
        {totals.map(([label, amount]) => (
          <div key={label} className="flex justify-between gap-4 py-1">
            <dt>{label}</dt>
            <dd className="num">{formatCurrency(amount)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-border pt-2 text-lg font-bold">
          <dt>{credit ? "Total credit (ZAR)" : "Total (ZAR)"}</dt>
          <dd className="num">{formatCurrency(doc.total)}</dd>
        </div>
      </dl>
      <p className="mt-8 break-words">{paidLine(doc)}</p>
      <p className="mt-2 text-muted-foreground">{footNote(doc)}</p>
      <p className="mt-10 border-t border-border pt-3 text-muted-foreground">
        {[supplier.legalName, supplier.email, supplier.telephone]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );
}

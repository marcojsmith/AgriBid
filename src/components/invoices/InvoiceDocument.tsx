import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, CircleSlash, Clock, Printer } from "lucide-react";

import { SoftPill } from "@/components/ds/SoftPill";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/currency";
import { formatSastLongDay } from "@/lib/dates";
import {
  addressLine,
  documentBadge,
  documentTitle,
  footNote,
  listAmount,
  lotLine,
  paidLine,
  type InvoiceData,
} from "@/lib/invoices";

import { InvoicePrintSheet } from "./InvoicePrintSheet";

const BADGE_ICON = {
  ok: CheckCircle2,
  warn: Clock,
  passed: CircleSlash,
} as const;

/**
 * One From / To block.
 *
 * @param props - Component props
 * @param props.label - "From" or "To"
 * @param props.name - The party
 * @param props.party - Its address and VAT number
 * @returns The block
 */
function Party({
  label,
  name,
  party,
}: {
  label: string;
  name: string;
  party: Parameters<typeof addressLine>[0] & { vatNumber?: string };
}) {
  return (
    <div className="border-b border-border py-3">
      <p className="text-meta font-bold text-muted-foreground uppercase">
        {label}
      </p>
      <p className="font-bold break-words">{name}</p>
      <p className="break-words">{addressLine(party)}</p>
      {party.vatNumber ? <p>VAT No. {party.vatNumber}</p> : null}
    </div>
  );
}

/**
 * A label and a figure.
 *
 * @param props - Component props
 * @param props.label - The label
 * @param props.value - The figure
 * @param props.total - The result line under a rule
 * @returns The row
 */
function Line({
  label,
  value,
  total = false,
}: {
  label: string;
  value: string;
  total?: boolean;
}) {
  return (
    <div
      className={
        total
          ? "mt-1 flex items-baseline justify-between gap-4 border-t border-border pt-3 pb-1 text-lg font-bold"
          : "flex items-baseline justify-between gap-4 py-1.5"
      }
    >
      <dt>{label}</dt>
      <dd className="num whitespace-nowrap">{value}</dd>
    </div>
  );
}

/**
 * The links to the documents that correct or are corrected by this one.
 *
 * @param props - Component props
 * @param props.doc - The document
 * @param props.linkTo - The path of a related document
 * @returns The list, or null when there are none
 */
function Related({
  doc,
  linkTo,
}: {
  doc: InvoiceData;
  linkTo: (documentId: string) => string;
}) {
  const links: { id: string; text: string }[] = [
    ...(doc.replaces
      ? [
          {
            id: doc.replaces.documentId,
            text: `Replaces tax invoice ${doc.replaces.number}`,
          },
        ]
      : []),
    ...(doc.replacedBy
      ? [
          {
            id: doc.replacedBy.documentId,
            text: `Replaced by ${doc.replacedBy.number}`,
          },
        ]
      : []),
    ...doc.creditNotes.map((note) => ({
      id: note.documentId,
      text: `Credit note ${note.number} (${listAmount("credit_note", note.total)})`,
    })),
    ...(doc.credits
      ? [
          {
            id: doc.credits.documentId,
            text: `Tax invoice ${doc.credits.number}`,
          },
        ]
      : []),
  ];
  if (links.length === 0) return null;
  return (
    <ul className="mt-2">
      {links.map((link) => (
        <li key={link.id}>
          <Link
            to={linkTo(link.id)}
            className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
          >
            {link.text}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * A tax invoice or credit note: the screen view, and the A4 sheet that prints
 * in its place (ADR 0068). Every figure is the stored one.
 *
 * @param props - Component props
 * @param props.doc - The document
 * @param props.linkTo - The path of a related document
 * @param props.children - Controls shown above the print button, never printed
 * @param props.footer - Shown under the print button, never printed
 * @returns The document
 */
export function InvoiceDocument({
  doc,
  linkTo,
  children,
  footer,
}: {
  doc: InvoiceData;
  linkTo: (documentId: string) => string;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const credit = doc.series === "credit_note";
  const badge = documentBadge(doc);
  return (
    <>
      <div className="print:hidden">
        <h1 className="font-display text-title-lg leading-tight font-semibold">
          {documentTitle(doc.series)}
        </h1>
        <div className="mt-1 flex items-start justify-between gap-4 border-b border-border py-3">
          <div>
            <p className="num font-bold">{doc.number}</p>
            <p className="text-sm text-muted-foreground">
              {formatSastLongDay(doc.issuedAt)}
            </p>
          </div>
          <SoftPill tone={badge.tone} icon={BADGE_ICON[badge.tone]}>
            {badge.label}
          </SoftPill>
        </div>
        <div className="md:grid md:grid-cols-2 md:gap-x-8">
          <Party
            label="From"
            name={doc.supplier.legalName}
            party={doc.supplier}
          />
          <Party label="To" name={doc.recipient.name} party={doc.recipient} />
        </div>
        <div className="border-b border-border py-3">
          <p className="font-bold">{doc.description}</p>
          <p className="text-sm break-words text-muted-foreground">
            {lotLine(doc.lot)}
          </p>
          {doc.credits ? (
            <p className="text-sm text-muted-foreground">
              Credits {doc.credits.number},{" "}
              {formatSastLongDay(doc.credits.issuedAt)} · {doc.paymentReference}
            </p>
          ) : null}
          <dl className="mt-1">
            <Line label="Quantity" value="1" />
            <Line
              label={credit ? "Value reduced" : "Amount excl. VAT"}
              value={formatCurrency(doc.amountExVat)}
            />
            <Line
              label={`${credit ? "VAT reduced" : "VAT"} (${String(doc.vatRatePct)}%)`}
              value={formatCurrency(doc.vat)}
            />
            <Line
              total
              label={credit ? "Total credit incl. VAT" : "Total incl. VAT"}
              value={formatCurrency(doc.total)}
            />
          </dl>
        </div>
        <p className="mt-3 break-words">{paidLine(doc)}</p>
        <p className="mt-2 text-sm text-muted-foreground">{footNote(doc)}</p>
        <Related doc={doc} linkTo={linkTo} />
        {children}
        <Button
          variant="outline"
          className="mt-4 h-12 w-full"
          onClick={() => {
            window.print();
          }}
        >
          <Printer aria-hidden="true" />
          Print or save as PDF
        </Button>
        {footer}
      </div>
      <InvoicePrintSheet doc={doc} />
    </>
  );
}

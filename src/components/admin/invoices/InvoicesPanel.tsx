import { Link } from "react-router-dom";
import { usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { CheckCircle2, CircleSlash, Clock } from "lucide-react";
import { api } from "convex/_generated/api";

import { Banner } from "@/components/ds/Banner";
import { SoftPill } from "@/components/ds/SoftPill";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedText } from "@/hooks/useDebouncedText";
import { formatSastDayMonth } from "@/lib/dates";
import {
  adminInvoicePath,
  listAmount,
  listBadge,
  ROLE_LABEL,
} from "@/lib/invoices";

import { WaitingInvoices } from "./WaitingInvoices";

/** Documents loaded per page. */
export const INVOICE_PAGE_SIZE = 20;
/** Matches the backend's cap on search results. */
const SEARCH_CAP = 50;
const SEARCH_DELAY_MS = 300;

type Row = FunctionReturnType<
  typeof api.admin.invoices.listDocuments
>["page"][number];
type Missing = FunctionReturnType<
  typeof api.admin.invoices.getInvoicingStatus
>["missing"][number];

/**
 * The word for a missing business field.
 *
 * @param key - The field
 * @returns "VAT number", "legal name" or "address"
 */
function missingWord(key: Missing): string {
  if (key === "vatNumber") return "VAT number";
  return key === "legalName" ? "legal name" : "address";
}

/**
 * "No tax invoices can be issued: the VAT number is not set."
 *
 * @param missing - What the business still has to enter
 * @returns The sentence
 */
function offText(missing: readonly Missing[]): string {
  const words = [...new Set(missing.map(missingWord))];
  const list =
    words.length > 1
      ? `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`
      : (words[0] ?? "business details");
  return `No tax invoices can be issued: the ${list} ${words.length > 1 ? "are" : "is"} not set.`;
}

const BADGE_ICON = {
  ok: CheckCircle2,
  warn: Clock,
  passed: CircleSlash,
} as const;

const GRID =
  "xl:grid xl:grid-cols-[8rem_4rem_minmax(0,1fr)_minmax(0,1fr)_8rem_13rem_3rem] xl:items-center xl:gap-x-3";

/**
 * One document in the list: a block on small screens, a row from `xl`.
 *
 * @param props - Component props
 * @param props.row - The document
 * @returns The item
 */
function DocumentRow({ row }: { row: Row }) {
  const badge = listBadge(row);
  const what =
    row.series === "credit_note"
      ? `Credit on ${row.credits?.number ?? "an invoice"}`
      : `${ROLE_LABEL[row.role]}${row.lotNumber === undefined ? "" : ` · Lot ${String(row.lotNumber)}`}`;
  return (
    <li className={`border-b border-border py-3 xl:py-2 ${GRID}`}>
      <div className="flex items-baseline justify-between gap-3 xl:contents">
        <p className="xl:contents">
          <span className="num font-bold xl:col-start-1">{row.number}</span>{" "}
          <span className="num text-sm text-muted-foreground xl:col-start-2 xl:text-body xl:text-foreground">
            {formatSastDayMonth(row.issuedAt)}
          </span>
        </p>
        <p className="num font-bold whitespace-nowrap xl:col-start-5 xl:row-start-1 xl:text-right xl:font-normal">
          {listAmount(row.series, row.total)}
        </p>
      </div>
      <p className="break-words xl:col-start-3 xl:row-start-1">
        {row.recipientName ?? "Name can't be read"}
      </p>
      <p className="text-sm text-muted-foreground xl:col-start-4 xl:row-start-1 xl:text-body xl:text-foreground">
        {what}
      </p>
      <div className="flex items-center justify-between gap-3 xl:contents">
        <SoftPill
          tone={badge.tone}
          icon={BADGE_ICON[badge.tone]}
          className="xl:col-start-6 xl:row-start-1"
        >
          {badge.label}
        </SoftPill>
        <Link
          to={adminInvoicePath(row.documentId)}
          aria-label={`Open ${row.number}`}
          className="inline-flex min-h-11 items-center font-bold text-primary xl:col-start-7 xl:row-start-1"
        >
          Open
        </Link>
      </div>
    </li>
  );
}

/**
 * The rows, or what to say when there are none.
 *
 * @param props - Component props
 * @param props.rows - The documents
 * @param props.empty - Shown with no rows
 * @returns The table-like list
 */
function DocumentList({ rows, empty }: { rows: Row[]; empty: string }) {
  if (rows.length === 0) {
    return <p className="py-4 text-body text-muted-foreground">{empty}</p>;
  }
  return (
    <>
      <div
        aria-hidden="true"
        className={`hidden border-b border-border py-2 text-meta font-bold text-muted-foreground uppercase ${GRID}`}
      >
        <span>Number</span>
        <span>Issued</span>
        <span>To</span>
        <span>For</span>
        <span className="text-right">Incl. VAT</span>
        <span>Status</span>
        <span />
      </div>
      <ul aria-label="Invoices and credit notes">
        {rows.map((row) => (
          <DocumentRow key={row.documentId} row={row} />
        ))}
      </ul>
    </>
  );
}

/**
 * Admin → Finance → Invoices (ADR 0068): whether invoices are being issued,
 * what waits, and every issued document with search.
 *
 * @returns The panel
 */
export function InvoicesPanel() {
  const invoicing = useQuery(api.admin.invoices.getInvoicingStatus);
  const search = useDebouncedText("", SEARCH_DELAY_MS);
  const term = search.settled.trim();
  const found = useQuery(
    api.admin.invoices.searchDocuments,
    term === "" ? "skip" : { term }
  );
  const all = usePaginatedQuery(
    api.admin.invoices.listDocuments,
    {},
    { initialNumItems: INVOICE_PAGE_SIZE }
  );

  return (
    <div>
      {invoicing && !invoicing.enabled ? (
        <Banner kind="warn" className="mb-5 items-start">
          {offText(invoicing.missing)}{" "}
          <Link
            to="/admin/business-info"
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            Add it in Business info
          </Link>
        </Banner>
      ) : null}

      <WaitingInvoices enabled={invoicing?.enabled === true} />

      <Input
        type="search"
        aria-label="Search invoices"
        placeholder="Search number, name or payment reference"
        value={search.text}
        onChange={(e) => {
          search.type(e.target.value);
        }}
        className="h-11 placeholder:text-sm"
      />
      {term === "" ? null : (
        <p className="mt-1 text-sm text-muted-foreground">
          Exact numbers and payment references find any document. Other text is
          searched in the newest {String(found?.scanned ?? 500)}, showing at
          most {String(SEARCH_CAP)}.
        </p>
      )}

      <div className="mt-2">
        {term !== "" ? (
          found === undefined ? (
            <div className="flex justify-center p-4">
              <LoadingIndicator />
            </div>
          ) : (
            <DocumentList
              rows={found.rows}
              empty="No invoices match that search."
            />
          )
        ) : all.status === "LoadingFirstPage" ? (
          <div className="flex justify-center p-4">
            <LoadingIndicator />
          </div>
        ) : (
          <>
            <DocumentList rows={all.results} empty="No invoices issued yet." />
            {all.status === "CanLoadMore" || all.status === "LoadingMore" ? (
              <Button
                variant="outline"
                className="mt-3 w-full md:w-auto"
                disabled={all.status === "LoadingMore"}
                onClick={() => {
                  all.loadMore(INVOICE_PAGE_SIZE);
                }}
              >
                Show more
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

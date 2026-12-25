import type { ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { CheckCircle2, Clock, Printer } from "lucide-react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { AmountRows, type AmountRow } from "@/components/ds/AmountRows";
import { BackLink } from "@/components/ds/LotNav";
import { SoftPill } from "@/components/ds/SoftPill";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/hooks/useNow";
import { formatSastDay } from "@/lib/dates";
import { LISTINGS_PATH } from "@/lib/myListings";
import { dueState, percentText } from "@/lib/payouts";

type Statement = NonNullable<
  FunctionReturnType<typeof api.sellerStatements.getMyPayoutStatement>
>;

/**
 * The deductions under the hammer price: each stored fee line, then VAT on the
 * commission. With no lines the commission is shown as it is stored.
 *
 * @param statement - The statement
 * @returns The rows, for `AmountRows`
 */
function statementRows(statement: Statement): AmountRow[] {
  const fees: AmountRow[] = statement.lines.map((line) => ({
    label:
      line.rate === undefined
        ? line.name
        : `${line.name} (${percentText(line.rate)})`,
    amount: line.amount,
    deduct: true,
  }));
  return [
    { label: "Hammer price", amount: statement.salePrice },
    ...(fees.length > 0
      ? fees
      : [
          {
            label: "Commission",
            amount: statement.commission,
            deduct: statement.commission > 0,
          },
        ]),
    {
      label: `VAT on commission (${String(statement.vatRatePct)}%)`,
      amount: statement.vat,
      deduct: statement.vat > 0,
    },
  ];
}

/**
 * The statement itself: what is printed, apart from the controls.
 *
 * @param props - Component props
 * @param props.statement - The stored payout statement
 * @returns The statement
 */
function StatementSheet({ statement }: { statement: Statement }) {
  // Ticks so a payout tips into "Overdue" at SAST midnight while open.
  const now = useNow(60_000);
  const paid = statement.status === "paid";
  const overdue = !paid && dueState(statement.dueAt, now).kind === "overdue";

  const lotLine = [
    statement.lotNumber === undefined
      ? undefined
      : `Lot ${String(statement.lotNumber)}`,
    statement.saleTitle,
  ]
    .filter(Boolean)
    .join(" · ");

  const facts: [string, string | undefined][] = [
    ["Seller", statement.sellerName],
    ["Payment reference", statement.paymentReference],
    [
      "Buyer payment confirmed",
      formatSastDay(statement.buyerPaymentConfirmedAt),
    ],
    paid
      ? [
          "Paid to you",
          statement.paidAt === undefined
            ? undefined
            : formatSastDay(statement.paidAt),
        ]
      : [overdue ? "Was due by" : "Due by", formatSastDay(statement.dueAt)],
    ["Transfer reference", statement.transferReference],
  ];

  return (
    <>
      <div className="mt-3 space-y-1 border-b border-border pb-4">
        <p className="font-display text-lead leading-tight font-semibold break-words">
          {statement.title}
        </p>
        {lotLine ? (
          <p className="text-sm text-muted-foreground">{lotLine}</p>
        ) : null}
        <SoftPill
          tone={paid ? "ok" : overdue ? "warn" : "passed"}
          icon={paid ? CheckCircle2 : Clock}
        >
          {paid ? "Paid" : overdue ? "Overdue" : "Pending"}
        </SoftPill>
      </div>
      <dl className="border-b border-border py-2 text-body">
        {facts.map(([label, value]) =>
          value ? (
            <div
              key={label}
              className="flex items-baseline justify-between gap-4 py-1.5"
            >
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="num min-w-0 text-right font-semibold break-words">
                {value}
              </dd>
            </div>
          ) : null
        )}
      </dl>
      <AmountRows
        cents
        className="mt-2"
        rows={statementRows(statement)}
        total={{
          label: paid ? "Net paid" : "Net payout",
          amount: statement.payout,
        }}
      />
      <p className="mt-4 text-sm text-muted-foreground">Not a tax invoice.</p>
      <Button
        variant="outline"
        className="mt-4 h-12 w-full print:hidden"
        onClick={() => {
          window.print();
        }}
      >
        <Printer aria-hidden="true" />
        Print or save as PDF
      </Button>
    </>
  );
}

/**
 * The seller's statement for the payout on one sold lot
 * (`/dashboard/listings/:lotId/statement`, ADR 0048). Every figure is the
 * stored one. It is saved through the browser's print dialog; the header,
 * footer and controls are left off the page.
 *
 * @returns The page
 */
export default function SellerStatement() {
  const { lotId } = useParams<{ lotId: string }>();
  const statement = useQuery(
    api.sellerStatements.getMyPayoutStatement,
    lotId ? { lotId: lotId as Id<"lots"> } : "skip"
  );

  let body: ReactNode;
  if (statement === undefined) {
    body = (
      <div role="status" aria-label="Loading" className="mt-4 space-y-3">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  } else if (statement === null) {
    body = (
      <p className="mt-4 text-body">We couldn&apos;t find this statement.</p>
    );
  } else {
    body = <StatementSheet statement={statement} />;
  }

  return (
    <div className="mx-auto max-w-form">
      {statement ? (
        <BackLink
          to={`${LISTINGS_PATH}/${statement.lotId}/sale`}
          className="print:hidden"
        >
          Sale details
        </BackLink>
      ) : (
        <BackLink to={LISTINGS_PATH} className="print:hidden">
          My listings
        </BackLink>
      )}
      {statement ? (
        <p className="mb-2 hidden font-display text-wordmark font-bold text-primary print:block">
          AgriBid
        </p>
      ) : null}
      <h1 className="font-display text-title-lg leading-tight font-semibold">
        Payout statement
      </h1>
      {body}
    </div>
  );
}

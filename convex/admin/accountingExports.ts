/**
 * Admin CSV exports for accounting (ADR 0046): fees (the `lotFees` ledger),
 * lot payments, registration deposits and seller payouts.
 *
 * Every amount is the stored one; nothing is worked out from today's rates.
 * Each export takes two South African calendar days (both included) and filters
 * on the date its rows were raised (`createdAt`). It returns one page of CSV:
 * call again with `continueCursor` until `isDone` and join the `csv` strings
 * (only the first has the header). They are mutations so that every page is
 * audit-logged. No ID numbers, bank details, addresses, documents, phone
 * numbers or email addresses are read into a row.
 */

import { v, type Infer, type ObjectType } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { mutation, type MutationCtx } from "../_generated/server";
import { logAudit } from "../admin_utils";
import {
  accountingRange,
  accountingReaders,
  isDemoSale,
  pageSizeWithin,
  saleBuyerId,
  type LotRef,
} from "../lib/accounting";
import { requireAdmin } from "../lib/auth";
import {
  CSV_BOM,
  csvDateTime,
  csvLine,
  csvMoney,
  csvNumber,
  type CsvCell,
} from "../lib/csv";

/** The most rows one page holds. */
const EXPORT_PAGE_LIMIT = 200;

const exportArgs = {
  /** First day, "YYYY-MM-DD" in South African time. */
  from: v.string(),
  /** Last day, included. */
  to: v.string(),
  /** `null` for the first page, then the last `continueCursor`. */
  cursor: v.union(v.string(), v.null()),
  /** Rows a page, at most {@link EXPORT_PAGE_LIMIT} (the default). */
  pageSize: v.optional(v.number()),
};
type ExportArgs = ObjectType<typeof exportArgs>;

const ExportPageValidator = v.object({
  csv: v.string(),
  rowCount: v.number(),
  isDone: v.boolean(),
  continueCursor: v.string(),
});

/** A column: its header and how to read it from a row's records. */
type Column<Row> = [header: string, cell: (row: Row) => CsvCell];

/**
 * The lot columns every export carries.
 *
 * @returns Lot number, lot title and sale
 */
function lotColumns<Row extends { ref: LotRef }>(): Column<Row>[] {
  return [
    ["Lot number", ({ ref }) => csvNumber(ref.lot?.lotNumber)],
    ["Lot title", ({ ref }) => ref.title],
    ["Sale", ({ ref }) => ref.sale],
  ];
}

/**
 * A yes/no cell.
 *
 * @param value - The answer
 * @returns "yes" or "no"
 */
function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

/**
 * Writes one page of an export and its audit entry.
 *
 * @param ctx - Mutation context
 * @param kind - The export, for the audit log
 * @param args - The range and cursor asked for
 * @param columns - The columns
 * @param rows - The page's rows
 * @param page - Where the page ended
 * @param page.isDone - True on the last page
 * @param page.continueCursor - The cursor for the next page
 * @returns The page as CSV
 */
async function writePage<Row>(
  ctx: MutationCtx,
  kind: "fees" | "lot_payments" | "deposits" | "payouts",
  args: ExportArgs,
  columns: Column<Row>[],
  rows: Row[],
  page: { isDone: boolean; continueCursor: string }
): Promise<Infer<typeof ExportPageValidator>> {
  const header =
    args.cursor === null
      ? CSV_BOM + csvLine(columns.map(([name]) => name))
      : "";
  const body = rows.map((row) => csvLine(columns.map(([, cell]) => cell(row))));
  await logAudit(ctx, {
    action: "ACCOUNTING_EXPORT",
    targetType: "accounting_export",
    targetId: kind,
    targetCount: rows.length,
    details: `${kind} export, ${args.from} to ${args.to}, ${args.cursor === null ? "first" : "next"} page`,
  });
  return {
    csv: header + body.join(""),
    rowCount: rows.length,
    isDone: page.isDone,
    continueCursor: page.continueCursor,
  };
}

/** The records behind one fee row. */
interface FeeRecords {
  fee: Doc<"lotFees">;
  ref: LotRef;
  payment: Doc<"lotPayments"> | null;
  payout: Doc<"sellerPayouts"> | null;
  partyId: string;
  party: string;
}

const FEE_COLUMNS: Column<FeeRecords>[] = [
  ["Date (SAST)", ({ fee }) => csvDateTime(fee.createdAt)],
  ["Recorded at (SAST)", ({ fee }) => csvDateTime(fee._creationTime)],
  ["Fee", ({ fee }) => fee.feeName],
  ["Charged to", ({ fee }) => fee.appliedTo],
  ["Sale price", ({ fee }) => csvMoney(fee.salePrice)],
  ["Amount (excl VAT)", ({ fee }) => csvMoney(fee.calculatedAmount)],
  [
    "Status",
    ({ fee, payment, payout }) =>
      fee.appliedTo === "buyer"
        ? (payment?.status ?? "no payment record")
        : (payout?.status ?? "no payout record"),
  ],
  ["Payment reference", ({ payment }) => payment?.reference],
  [
    "Payout reference",
    ({ fee, payout }) =>
      fee.appliedTo === "seller" ? payout?.paidReference : undefined,
  ],
  ...lotColumns<FeeRecords>(),
  ["Party", ({ party }) => party],
  ["Party user id", ({ partyId }) => partyId],
  ["Demo sale", ({ ref, payment }) => yesNo(isDemoSale(ref.lot, payment))],
];

/**
 * Admin: fee ledger rows written in the range (a sale's settlement; a
 * commission taken from the setting, when the buyer's payment was confirmed).
 */
export const exportFees = mutation({
  args: exportArgs,
  returns: ExportPageValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { start, end } = accountingRange(args.from, args.to);
    const page = await ctx.db
      .query("lotFees")
      .withIndex("by_createdAt", (q) =>
        q.gte("createdAt", start).lt("createdAt", end)
      )
      .paginate({
        cursor: args.cursor,
        numItems: pageSizeWithin(args.pageSize, EXPORT_PAGE_LIMIT),
      });
    const read = accountingReaders(ctx);
    const rows = await Promise.all(
      page.page.map(async (fee): Promise<FeeRecords> => {
        const [ref, payment, payout] = await Promise.all([
          read.lot(fee.lotId),
          read.payment(fee.lotId),
          read.payout(fee.lotId),
        ]);
        const partyId =
          fee.appliedTo === "buyer"
            ? saleBuyerId(ref.lot, payment)
            : (ref.lot?.sellerId ??
              payout?.sellerId ??
              payment?.sellerId ??
              "");
        const party = partyId === "" ? "" : await read.name(partyId);
        return { fee, ref, payment, payout, partyId, party };
      })
    );
    return await writePage(ctx, "fees", args, FEE_COLUMNS, rows, page);
  },
});

/** The records behind one payment row. */
interface PaymentRecords {
  payment: Doc<"lotPayments">;
  ref: LotRef;
  buyer: string;
}

const PAYMENT_COLUMNS: Column<PaymentRecords>[] = [
  ["Date (SAST)", ({ payment }) => csvDateTime(payment.createdAt)],
  ["Pay by", ({ payment }) => csvDateTime(payment.payBy)],
  ["Buyer said paid", ({ payment }) => csvDateTime(payment.paidClaimedAt)],
  ["Confirmed", ({ payment }) => csvDateTime(payment.confirmedAt)],
  ["Status", ({ payment }) => payment.status],
  ["Payment reference", ({ payment }) => payment.reference],
  ...lotColumns<PaymentRecords>(),
  ["Buyer", ({ buyer }) => buyer],
  ["Buyer user id", ({ payment }) => payment.buyerId],
  ["Hammer price", ({ payment }) => csvMoney(payment.bid)],
  ["Buyer fees (excl VAT)", ({ payment }) => csvMoney(payment.premium)],
  ["VAT", ({ payment }) => csvMoney(payment.vat)],
  ["Total", ({ payment }) => csvMoney(payment.total)],
  ["Deposit credit", ({ payment }) => csvMoney(payment.depositCredit)],
  ["Amount due", ({ payment }) => csvMoney(payment.amountDue)],
  ["Demo sale", ({ ref, payment }) => yesNo(isDemoSale(ref.lot, payment))],
];

/** Admin: won-lot payments raised (the lot sold) in the range, any status. */
export const exportLotPayments = mutation({
  args: exportArgs,
  returns: ExportPageValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { start, end } = accountingRange(args.from, args.to);
    const page = await ctx.db
      .query("lotPayments")
      .withIndex("by_createdAt", (q) =>
        q.gte("createdAt", start).lt("createdAt", end)
      )
      .paginate({
        cursor: args.cursor,
        numItems: pageSizeWithin(args.pageSize, EXPORT_PAGE_LIMIT),
      });
    const read = accountingReaders(ctx);
    const rows = await Promise.all(
      page.page.map(async (payment): Promise<PaymentRecords> => ({
        payment,
        ref: await read.lot(payment.lotId),
        buyer: await read.name(payment.buyerId),
      }))
    );
    return await writePage(
      ctx,
      "lot_payments",
      args,
      PAYMENT_COLUMNS,
      rows,
      page
    );
  },
});

/** The records behind one deposit row. */
interface DepositRecords {
  deposit: Doc<"registrationDeposits">;
  ref: LotRef;
  buyer: string;
}

const DEPOSIT_COLUMNS: Column<DepositRecords>[] = [
  ["Date (SAST)", ({ deposit }) => csvDateTime(deposit.createdAt)],
  ["Buyer said paid", ({ deposit }) => csvDateTime(deposit.paidClaimedAt)],
  ["Received", ({ deposit }) => csvDateTime(deposit.receivedAt)],
  ["Credited", ({ deposit }) => csvDateTime(deposit.creditedAt)],
  ["Refund requested", ({ deposit }) => csvDateTime(deposit.refundRequestedAt)],
  ["Refunded", ({ deposit }) => csvDateTime(deposit.refundedAt)],
  ["Status", ({ deposit }) => deposit.status],
  ["Payment reference", ({ deposit }) => deposit.reference],
  ...lotColumns<DepositRecords>(),
  ["Buyer", ({ buyer }) => buyer],
  ["Buyer user id", ({ deposit }) => deposit.userId],
  ["Deposit amount", ({ deposit }) => csvMoney(deposit.amount)],
  ["Received amount", ({ deposit }) => csvMoney(deposit.receivedAmount)],
  ["Credited amount", ({ deposit }) => csvMoney(deposit.creditedAmount)],
  ["Refunded amount", ({ deposit }) => csvMoney(deposit.refundedAmount)],
];

/**
 * Admin: registration deposits whose reference was issued in the range, any
 * status. The lot columns name the lot the deposit was credited to.
 */
export const exportDeposits = mutation({
  args: exportArgs,
  returns: ExportPageValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { start, end } = accountingRange(args.from, args.to);
    const page = await ctx.db
      .query("registrationDeposits")
      .withIndex("by_createdAt", (q) =>
        q.gte("createdAt", start).lt("createdAt", end)
      )
      .paginate({
        cursor: args.cursor,
        numItems: pageSizeWithin(args.pageSize, EXPORT_PAGE_LIMIT),
      });
    const read = accountingReaders(ctx);
    const rows = await Promise.all(
      page.page.map(async (deposit): Promise<DepositRecords> => ({
        deposit,
        ref: await read.lot(deposit.creditedLotId),
        buyer: await read.name(deposit.userId),
      }))
    );
    return await writePage(ctx, "deposits", args, DEPOSIT_COLUMNS, rows, page);
  },
});

/** The records behind one payout row. */
interface PayoutRecords {
  payout: Doc<"sellerPayouts">;
  payment: Doc<"lotPayments"> | null;
  ref: LotRef;
  seller: string;
}

const PAYOUT_COLUMNS: Column<PayoutRecords>[] = [
  ["Date (SAST)", ({ payout }) => csvDateTime(payout.createdAt)],
  ["Recorded at (SAST)", ({ payout }) => csvDateTime(payout._creationTime)],
  ["Due", ({ payout }) => csvDateTime(payout.dueAt)],
  ["Paid", ({ payout }) => csvDateTime(payout.paidAt)],
  ["Status", ({ payout }) => payout.status],
  ["Payment reference", ({ payment }) => payment?.reference],
  ["Payout reference", ({ payout }) => payout.paidReference],
  ...lotColumns<PayoutRecords>(),
  ["Seller", ({ seller }) => seller],
  ["Seller user id", ({ payout }) => payout.sellerId],
  ["Sale price", ({ payout }) => csvMoney(payout.salePrice)],
  ["Commission (excl VAT)", ({ payout }) => csvMoney(payout.commission)],
  ["VAT", ({ payout }) => csvMoney(payout.vat)],
  ["Payout", ({ payout }) => csvMoney(payout.payout)],
];

/**
 * Admin: seller payouts raised (the buyer's payment confirmed) in the range,
 * paid or not.
 */
export const exportPayouts = mutation({
  args: exportArgs,
  returns: ExportPageValidator,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { start, end } = accountingRange(args.from, args.to);
    const page = await ctx.db
      .query("sellerPayouts")
      .withIndex("by_createdAt", (q) =>
        q.gte("createdAt", start).lt("createdAt", end)
      )
      .paginate({
        cursor: args.cursor,
        numItems: pageSizeWithin(args.pageSize, EXPORT_PAGE_LIMIT),
      });
    const read = accountingReaders(ctx);
    const rows = await Promise.all(
      page.page.map(async (payout): Promise<PayoutRecords> => ({
        payout,
        payment: await ctx.db.get("lotPayments", payout.paymentId),
        ref: await read.lot(payout.lotId),
        seller: await read.name(payout.sellerId),
      }))
    );
    return await writePage(ctx, "payouts", args, PAYOUT_COLUMNS, rows, page);
  },
});

/// <reference types="vite/client" />

/**
 * Seed data shared by the accounting export and reconciliation tests.
 */

import { convexTest } from "convex-test";

import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

export const SELLER = "user_seller";
export const BUYER = "user_buyer";
export const ADMIN = "user_admin";

/**
 * A fresh in-memory deployment.
 *
 * @returns The test context
 */
export const makeContext = () => convexTest(schema, modules);
export type Ctx = ReturnType<typeof makeContext>;

/**
 * The deployment as one signed-in user.
 *
 * @param t - Test context
 * @param subject - The user id
 * @returns The context with that identity
 */
export const as = (t: Ctx, subject: string) => t.withIdentity({ subject });

/**
 * An instant given as a South African wall-clock time.
 *
 * @param value - "YYYY-MM-DDTHH:mm:ss"
 * @returns Epoch ms
 */
export const sast = (value: string): number => Date.parse(`${value}+02:00`);

/** Values that must never reach an export. */
export const PRIVATE_VALUES = [
  "secret-id-number",
  "secret-phone",
  "secret-email@example.com",
  "secret-bank-account",
  "secret-collection-address",
];

/**
 * Seeds the seller, buyer and admin (with private fields) and one sale.
 *
 * @param t - Test context
 * @returns The sale id
 */
export async function seedPeople(t: Ctx): Promise<Id<"auctions">> {
  return await t.run(async (ctx) => {
    for (const [userId, role, name] of [
      [SELLER, "seller", "Highveld Implements"],
      [BUYER, "buyer", "Thandi N."],
      [ADMIN, "admin", "Marco S."],
    ] as const) {
      await ctx.db.insert("profiles", {
        userId,
        role,
        name,
        isVerified: true,
        idNumber: "secret-id-number",
        phoneNumber: "secret-phone",
        email: "secret-email@example.com",
        collectionAddress: "secret-collection-address",
        createdAt: 1,
        updatedAt: 1,
      });
    }
    return await ctx.db.insert("auctions", {
      title: "Spring Clearance",
      status: "closed",
      startTime: 1,
      endTime: 2,
      createdBy: ADMIN,
      createdAt: 1,
      updatedAt: 1,
    });
  });
}

/**
 * Seeds one lot.
 *
 * @param t - Test context
 * @param auctionId - The sale
 * @param overrides - Fields to change
 * @returns The lot id
 */
export async function seedLot(
  t: Ctx,
  auctionId: Id<"auctions">,
  overrides: Partial<Doc<"lots">> = {}
): Promise<Id<"lots">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lots", {
      title: "Kubota M110",
      make: "Kubota",
      model: "M110",
      year: 2019,
      operatingHours: 100,
      location: "Bethal",
      reservePrice: 0,
      startingPrice: 1000,
      currentPrice: 100_000,
      minIncrement: 500,
      sellerId: SELLER,
      status: "sold",
      winnerId: BUYER,
      auctionId,
      lotNumber: 7,
      images: [],
      ...overrides,
    })
  );
}

/**
 * Seeds a lot's payment: R 100 000 hammer, R 5 000 premium, R 750 VAT.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param overrides - Fields to change
 * @returns The payment id
 */
export async function seedPayment(
  t: Ctx,
  lotId: Id<"lots">,
  overrides: Partial<Doc<"lotPayments">> = {}
): Promise<Id<"lotPayments">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lotPayments", {
      lotId,
      buyerId: BUYER,
      sellerId: SELLER,
      reference: "AB-PAY01",
      bid: 100_000,
      premium: 5_000,
      vat: 750,
      total: 105_750,
      depositCredit: 0,
      amountDue: 105_750,
      status: "confirmed",
      payBy: sast("2026-12-05T23:59:00"),
      createdAt: sast("2026-12-01T12:00:00"),
      updatedAt: sast("2026-12-02T12:00:00"),
      confirmedAt: sast("2026-12-02T12:00:00"),
      ...overrides,
    })
  );
}

/**
 * Seeds a lot's payout: R 8 000 commission and R 1 200 VAT.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param paymentId - Its payment
 * @param overrides - Fields to change
 * @returns The payout id
 */
export async function seedPayout(
  t: Ctx,
  lotId: Id<"lots">,
  paymentId: Id<"lotPayments">,
  overrides: Partial<Doc<"sellerPayouts">> = {}
): Promise<Id<"sellerPayouts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("sellerPayouts", {
      lotId,
      paymentId,
      sellerId: SELLER,
      salePrice: 100_000,
      commission: 8_000,
      vatRatePct: 15,
      vat: 1_200,
      payout: 90_800,
      status: "pending",
      confirmedAt: sast("2026-12-02T12:00:00"),
      dueAt: sast("2026-12-09T12:00:00"),
      createdAt: sast("2026-12-02T12:00:00"),
      updatedAt: sast("2026-12-02T12:00:00"),
      ...overrides,
    })
  );
}

/**
 * Seeds one fee ledger row: the buyer's R 5 000 premium by default.
 *
 * @param t - Test context
 * @param lotId - The lot
 * @param overrides - Fields to change
 * @returns The row id
 */
export async function seedFee(
  t: Ctx,
  lotId: Id<"lots">,
  overrides: Partial<Doc<"lotFees">> = {}
): Promise<Id<"lotFees">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("lotFees", {
      lotId,
      source: "auction",
      feeName: "Auction Buyer Premium",
      appliedTo: "buyer",
      feeType: "percentage",
      rate: 0.05,
      salePrice: 100_000,
      calculatedAmount: 5_000,
      createdAt: sast("2026-12-01T12:00:00"),
      ...overrides,
    })
  );
}

/**
 * Seeds the buyer's received deposit, credited R 5 000 against a lot.
 *
 * @param t - Test context
 * @param lotId - The lot it was credited to
 * @param overrides - Fields to change
 * @returns The deposit id
 */
export async function seedDeposit(
  t: Ctx,
  lotId: Id<"lots">,
  overrides: Partial<Doc<"registrationDeposits">> = {}
): Promise<Id<"registrationDeposits">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("registrationDeposits", {
      userId: BUYER,
      reference: "AB-DEP09",
      status: "received",
      amount: 5_000,
      receivedAmount: 5_000,
      creditedAmount: 5_000,
      creditedLotId: lotId,
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    })
  );
}

/**
 * Reads CSV text (RFC 4180) into rows of fields, dropping the byte order mark.
 *
 * @param csv - The CSV
 * @returns The rows
 */
export function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const text = csv.startsWith("\uFEFF") ? csv.slice(1) : csv;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quoted) {
      if (char !== '"') field += char;
      else if (text.charAt(i + 1) === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\r" && text.charAt(i + 1) === "\n") {
      rows.push([...row, field]);
      row = [];
      field = "";
      i++;
    } else field += char;
  }
  return rows;
}

/**
 * Turns CSV rows under a header into objects keyed by column name.
 *
 * @param rows - Parsed rows, header first
 * @returns One object per data row
 */
export function asRecords(rows: string[][]): Record<string, string>[] {
  const [header = [], ...data] = rows;
  return data.map((row) => {
    const values = [...row];
    return Object.fromEntries(
      header.map((name) => [name, values.shift() ?? ""])
    );
  });
}

/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ADMIN,
  BUYER,
  SELLER,
  as,
  makeContext,
  seedLot,
  seedPayment,
  seedPeople,
  type Ctx,
} from "./accounting.testHelpers";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { decryptPII, encryptPII } from "./lib/encryption";
import { createLotPayment } from "./lib/lotPayments";

const PAGE = { paginationOpts: { numItems: 50, cursor: null } };
const DAY = 24 * 60 * 60 * 1000;

const BUSINESS = {
  "business.legalName": "AgriBid (Pty) Ltd",
  "business.vatNo": "4123 456 789",
  "business.streetAddress": "1 Farm Road",
  "business.addressLocality": "Bethal",
  "business.postalCode": "2310",
};

/**
 * Writes settings rows.
 *
 * @param t - Test context
 * @param values - Key to value
 */
async function setSettings(
  t: Ctx,
  values: Record<string, string | number> = BUSINESS
) {
  await t.run(async (ctx) => {
    for (const [key, value] of Object.entries(values)) {
      const row = await ctx.db
        .query("settings")
        .withIndex("by_key", (q) => q.eq("key", key))
        .unique();
      if (row) await ctx.db.patch("settings", row._id, { value });
      else
        await ctx.db.insert("settings", {
          key,
          value,
          updatedAt: 1,
        });
    }
  });
}

/**
 * Changes a profile, encrypting the given PII fields.
 *
 * @param t - Test context
 * @param userId - Whose
 * @param plain - Fields stored as they are
 * @param secret - Fields stored encrypted
 */
async function setProfile(
  t: Ctx,
  userId: string,
  plain: Partial<Doc<"profiles">>,
  secret: Record<string, string> = {}
) {
  const encrypted: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(secret)) {
    encrypted[key] = await encryptPII(value);
  }
  await t.run(async (ctx) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique();
    if (!profile) throw new Error("no profile");
    await ctx.db.patch("profiles", profile._id, { ...plain, ...encrypted });
  });
}

const address = (name: string) => ({
  fullName: name,
  streetAddress: `${name} street`,
  town: "Ermelo",
  postalCode: "2350",
});

/**
 * A sold lot awaiting payment, with buyer and seller ready to be invoiced.
 *
 * @param t - Test context
 * @param payment - Payment fields to change
 * @param lot - Lot fields to change
 * @returns The sale, lot and payment ids
 */
async function seedSale(
  t: Ctx,
  payment: Partial<Doc<"lotPayments">> = {},
  lot: Partial<Doc<"lots">> = {}
) {
  const auctionId = await seedPeople(t);
  await setProfile(t, BUYER, {}, address("Thandi Nkosi"));
  await setProfile(
    t,
    SELLER,
    { companyName: "Highveld Implements CC" },
    {
      ...address("Sam Seller"),
    }
  );
  const lotId = await seedLot(t, auctionId, {
    resolvedSellerCommissionPct: 0.08,
    ...lot,
  });
  const paymentId = await seedPayment(t, lotId, {
    status: "awaiting",
    confirmedAt: undefined,
    vatRatePct: 15,
    ...payment,
  });
  return { auctionId, lotId, paymentId };
}

const confirm = (t: Ctx, paymentId: Id<"lotPayments">) =>
  as(t, ADMIN).mutation(api.admin.lotPayments.confirmLotPayment, { paymentId });

const documents = (t: Ctx) =>
  t.run(async (ctx) => ctx.db.query("invoiceDocuments").collect());
const waiting = (t: Ctx) =>
  t.run(async (ctx) => ctx.db.query("invoiceWaiting").collect());

/**
 * Confirms a sale with invoicing on.
 *
 * @param t - Test context
 * @returns The sale and its two documents
 */
async function issued(t: Ctx) {
  await setSettings(t);
  const sale = await seedSale(t);
  await confirm(t, sale.paymentId);
  const rows = await documents(t);
  const buyer = rows.find((d) => d.role === "buyer");
  const seller = rows.find((d) => d.role === "seller");
  if (!buyer || !seller) throw new Error("not issued");
  return { ...sale, buyer, seller };
}

describe("invoicing off and on", () => {
  it("issues nothing and queues both while the business is incomplete", async () => {
    const t = makeContext();
    const { paymentId } = await seedSale(t);
    await confirm(t, paymentId);

    expect(await documents(t)).toHaveLength(0);
    const rows = await waiting(t);
    expect(rows.map((r) => [r.role, r.reason]).sort()).toEqual([
      ["buyer", "invoicing_off"],
      ["seller", "invoicing_off"],
    ]);
    for (const row of rows) {
      expect(row.dueAt - row.confirmedAt).toBe(21 * DAY);
    }
  });

  it.each(Object.keys(BUSINESS))("is off without %s", async (key) => {
    const t = makeContext();
    await setSettings(t, { ...BUSINESS, [key]: "  " });
    const { paymentId } = await seedSale(t);
    await confirm(t, paymentId);
    expect(await documents(t)).toHaveLength(0);
  });

  it.each(["5123456789", "412345678", "41234567890"])(
    "is off for the VAT number %s",
    async (vatNo) => {
      const t = makeContext();
      await setSettings(t, { ...BUSINESS, "business.vatNo": vatNo });
      await seedSale(t);
      const status = await as(t, ADMIN).query(
        api.admin.invoices.getInvoicingStatus,
        {}
      );
      expect(status.enabled).toBe(false);
      expect(status.missing).toEqual(["vatNumber"]);
    }
  );

  it("issues buyer and seller invoices on confirmation", async () => {
    const t = makeContext();
    const { buyer, seller, lotId } = await issued(t);

    expect([buyer.number, seller.number]).toEqual(["INV-000001", "INV-000002"]);
    expect(buyer).toMatchObject({
      recipientId: BUYER,
      amountExVat: 5_000,
      vat: 750,
      total: 5_750,
      vatRatePct: 15,
      description:
        "Buyer's premium and fees on the purchase of a lot at auction",
      paymentReference: "AB-PAY01",
      lotId,
    });
    expect(buyer.supplier).toMatchObject({
      legalName: "AgriBid (Pty) Ltd",
      vatNumber: "4123456789",
    });
    expect(seller).toMatchObject({
      recipientId: SELLER,
      amountExVat: 8_000,
      vat: 1_200,
      total: 9_200,
      hammerPrice: 100_000,
      netPayout: 90_800,
    });
    expect(buyer.recipient).not.toContain("Thandi");
    expect(
      JSON.parse((await decryptPII(seller.recipient)) ?? "")
    ).toMatchObject({ name: "Highveld Implements CC" });
    expect(await waiting(t)).toHaveLength(0);
    const logs = await t.run(async (ctx) =>
      ctx.db.query("auditLogs").collect()
    );
    const invoiceLogs = logs.filter((l) => l.action === "INVOICE_ISSUED");
    expect(invoiceLogs).toHaveLength(2);
    expect(JSON.stringify(invoiceLogs)).not.toContain("Thandi");
  });

  it("names the premium percentage only when it was stored at the sale", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t, { premiumRate: 0.05 });
    await confirm(t, paymentId);
    const [buyer] = await documents(t);
    expect(buyer?.description).toBe(
      "Buyer's premium (5%) on the purchase of a lot at auction"
    );
  });

  it("stores the VAT rate on new payments", async () => {
    const t = makeContext();
    const auctionId = await seedPeople(t);
    const lotId = await seedLot(t, auctionId);
    await t.run(async (ctx) => {
      const lot = await ctx.db.get("lots", lotId);
      if (!lot) throw new Error("no lot");
      const payment = await createLotPayment(ctx, lot, BUYER, 100_000, 1);
      expect(payment?.vatRatePct).toBe(15);
    });
  });

  it("issues when the deposit covers the payment in full", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("registrationDeposits", {
        userId: BUYER,
        reference: "AB-DEP01",
        status: "awaiting",
        amount: 200_000,
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const deposit = await t.run(async (ctx) =>
      ctx.db.query("registrationDeposits").first()
    );
    if (!deposit) throw new Error("no deposit");
    await as(t, ADMIN).mutation(api.admin.registration.markDepositReceived, {
      userId: BUYER,
      receivedAmount: 200_000,
    });
    const payment = await t.run(async (ctx) =>
      ctx.db.get("lotPayments", paymentId)
    );
    expect(payment?.status).toBe("confirmed");
    expect(await documents(t)).toHaveLength(2);
  });
});

describe("a deposit that covers a lot at the sale", () => {
  it("issues both invoices once the sale mutation has committed", async () => {
    vi.useFakeTimers();
    const t = makeContext();
    await setSettings(t);
    const { lotId, paymentId } = await seedSale(t);
    await t.run(async (ctx) => {
      await ctx.db.delete("lotPayments", paymentId);
      await ctx.db.insert("registrationDeposits", {
        userId: BUYER,
        reference: "AB-DEP01",
        status: "received",
        amount: 200_000,
        createdAt: 1,
        updatedAt: 1,
      });
      const lot = await ctx.db.get("lots", lotId);
      if (!lot) throw new Error("no lot");
      await createLotPayment(ctx, lot, BUYER, 100_000, Date.now());
    });
    // Queued by the sale mutation itself, so a job that never runs loses nothing.
    expect((await waiting(t)).map((r) => [r.role, r.reason])).toEqual([
      ["buyer", "error"],
      ["seller", "error"],
    ]);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await waiting(t)).toHaveLength(0);
    expect((await documents(t)).map((d) => d.role)).toEqual([
      "buyer",
      "seller",
    ]);
    vi.useRealTimers();
  });
});

describe("holds", () => {
  it.each([
    ["streetAddress", "recipient_address_missing"],
    ["town", "recipient_address_missing"],
    ["postalCode", "recipient_address_missing"],
    ["fullName", "recipient_name_missing"],
  ] as const)("holds the buyer without %s", async (field, reason) => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t);
    await setProfile(t, BUYER, { [field]: undefined });
    await confirm(t, paymentId);
    expect((await documents(t)).map((d) => d.role)).toEqual(["seller"]);
    expect(await waiting(t)).toMatchObject([{ role: "buyer", reason }]);
  });

  it("holds a seller with no address and a VAT vendor with no number", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t);
    await setProfile(t, SELLER, { streetAddress: undefined });
    await setProfile(t, BUYER, { vatRegistered: true });
    await confirm(t, paymentId);
    expect(await documents(t)).toHaveLength(0);
    expect((await waiting(t)).map((r) => r.reason).sort()).toEqual([
      "recipient_address_missing",
      "recipient_vat_number_missing",
    ]);
  });

  it("uses the current rate for an old payment only when it gives the stored VAT", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t, { vatRatePct: undefined });
    await confirm(t, paymentId);
    expect(await documents(t)).toHaveLength(2);

    const other = makeContext();
    await setSettings(other, { ...BUSINESS, vat_rate_pct: 20 });
    const sale = await seedSale(other, { vatRatePct: undefined });
    await confirm(other, sale.paymentId);
    expect((await documents(other)).map((d) => d.role)).toEqual(["seller"]);
    expect(await waiting(other)).toMatchObject([
      { role: "buyer", reason: "vat_rate_unknown" },
    ]);
  });

  it("confirms the payment even when a recipient's details cannot be read", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t);
    // Looks encrypted, so decryption is tried and fails.
    await setProfile(t, BUYER, {
      streetAddress: "AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });
    await confirm(t, paymentId);
    const payment = await t.run(async (ctx) =>
      ctx.db.get("lotPayments", paymentId)
    );
    expect(payment?.status).toBe("confirmed");
    expect(await waiting(t)).toMatchObject([
      { role: "buyer", reason: "details_unreadable" },
    ]);
    expect((await documents(t)).map((d) => d.number)).toEqual(["INV-000001"]);
  });

  it("confirms and queues when issuing throws, leaving no gap", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t);
    // A duplicate sequence row makes `.unique()` throw while issuing.
    await t.run(async (ctx) => {
      for (const next of [1, 1]) {
        await ctx.db.insert("invoiceSequences", {
          series: "invoice",
          prefix: "INV-",
          next,
        });
      }
    });
    await confirm(t, paymentId);
    expect(await documents(t)).toHaveLength(0);
    expect((await waiting(t)).map((r) => r.reason)).toEqual(["error", "error"]);
    const payouts = await t.run(async (ctx) =>
      ctx.db.query("sellerPayouts").collect()
    );
    expect(payouts).toHaveLength(1);
  });

  it("raises no invoice for a zero fee", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(
      t,
      { premium: 0, vat: 0 },
      { resolvedSellerCommissionPct: 0 }
    );
    await confirm(t, paymentId);
    expect(await documents(t)).toHaveLength(0);
    expect(await waiting(t)).toHaveLength(0);
  });

  it.each([{ buyerId: "mock-buyer-1" }, { sellerId: "mock-seller" }])(
    "skips the demo sale %o",
    async (override) => {
      const t = makeContext();
      await setSettings(t);
      const { paymentId } = await seedSale(t, override);
      await confirm(t, paymentId);
      expect(await documents(t)).toHaveLength(0);
      expect(await waiting(t)).toHaveLength(0);
    }
  );

  it("queues nothing from the legacy payout backfill", async () => {
    const t = makeContext();
    await setSettings(t);
    await seedSale(t, { status: "confirmed", confirmedAt: 5 });
    await t.mutation(internal.sellerPayouts.backfillLegacyPayouts, {});
    expect(await documents(t)).toHaveLength(0);
    expect(await waiting(t)).toHaveLength(0);
  });

  it("drops a waiting row whose payment is gone", async () => {
    const t = makeContext();
    const { paymentId } = await seedSale(t);
    await confirm(t, paymentId);
    await t.run(async (ctx) => ctx.db.delete("lotPayments", paymentId));
    await as(t, ADMIN).mutation(api.admin.invoices.issueWaiting, {});
    expect(await waiting(t)).toHaveLength(0);
  });

  it("never issues twice", async () => {
    const t = makeContext();
    const { paymentId } = await issued(t);
    for (const role of ["buyer", "seller"] as const) {
      await t.mutation(internal.invoices.processInvoice, { paymentId, role });
    }
    expect(await documents(t)).toHaveLength(2);
  });
});

describe("issuing what waited", () => {
  it("issues complete waiting invoices in batches and keeps the rest", async () => {
    const t = makeContext();
    const { paymentId } = await seedSale(t);
    await setProfile(t, SELLER, { streetAddress: undefined });
    await confirm(t, paymentId);
    await setSettings(t);
    expect(await documents(t)).toHaveLength(0);

    const result = await as(t, ADMIN).mutation(
      api.admin.invoices.issueWaiting,
      {}
    );
    expect(result).toMatchObject({ issued: 1, stillWaiting: 1, done: true });
    const list = await as(t, ADMIN).query(api.admin.invoices.listWaiting, PAGE);
    expect(list.page).toMatchObject([
      {
        role: "seller",
        reason: "recipient_address_missing",
        total: 9_200,
        recipientName: "Highveld Implements CC",
        lotNumber: 7,
      },
    ]);
  });

  it("issues a user's own waiting invoices when they save their details", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId, lotId } = await seedSale(t);
    await setProfile(t, BUYER, { streetAddress: undefined });
    await confirm(t, paymentId);

    const before = await as(t, BUYER).query(api.invoices.getMyLotDocuments, {
      lotId,
    });
    expect(before?.documents).toHaveLength(0);
    expect(before?.waiting).toMatchObject({
      reason: "recipient_address_missing",
    });

    const result = await as(t, BUYER).mutation(
      api.invoices.saveMyInvoiceDetails,
      {
        name: "Thandi Farming CC",
        streetAddress: "2 New Road",
        town: "Ermelo",
        postalCode: "2350",
        vatNumber: "4999 999 999",
      }
    );
    expect(result).toEqual({ issued: 1 });

    const after = await as(t, BUYER).query(api.invoices.getMyLotDocuments, {
      lotId,
    });
    expect(after?.waiting).toBeNull();
    const id = after?.documents[0]?.documentId;
    if (!id) throw new Error("no document");
    const view = await as(t, BUYER).query(api.invoices.getMyDocument, {
      documentId: id,
    });
    expect(view?.recipient).toEqual({
      name: "Thandi Farming CC",
      streetAddress: "2 New Road",
      town: "Ermelo",
      postalCode: "2350",
      vatNumber: "4999999999",
    });
  });

  it("keeps KYC fields and the public name untouched and audits the change", async () => {
    const t = makeContext();
    await seedSale(t);
    const read = () =>
      t.run(async (ctx) =>
        ctx.db
          .query("profiles")
          .withIndex("by_userId", (q) => q.eq("userId", SELLER))
          .unique()
      );
    const before = await read();
    await as(t, SELLER).mutation(api.invoices.saveMyInvoiceDetails, {
      name: "Another Name",
      streetAddress: "9 Other Road",
      town: "Ermelo",
      postalCode: "2350",
    });
    const after = await read();
    expect(after).toMatchObject({
      companyName: before?.companyName,
      fullName: before?.fullName,
      streetAddress: before?.streetAddress,
    });
    expect(after?.publicName).toBe(before?.publicName);
    expect(await decryptPII(after?.invoiceName)).toBe("Another Name");
    // An unchanged value is not stored, so a later profile edit still applies.
    expect(after?.invoiceTown).toBeUndefined();

    const mine = await as(t, SELLER).query(
      api.invoices.getMyInvoiceDetails,
      {}
    );
    expect(mine).toMatchObject({
      name: "Another Name",
      streetAddress: "9 Other Road",
      town: "Ermelo",
      missing: [],
    });
    const logs = await t.run(async (ctx) =>
      ctx.db.query("auditLogs").collect()
    );
    expect(logs.map((l) => l.action)).toContain("INVOICE_DETAILS_CHANGED");
    expect(JSON.stringify(logs)).not.toContain("Another Name");

    // Saving the same values again is not a change.
    await as(t, SELLER).mutation(api.invoices.saveMyInvoiceDetails, {
      name: "Another Name",
      streetAddress: "9 Other Road",
      town: "Ermelo",
      postalCode: "2350",
    });
    const again = await t.run(async (ctx) =>
      ctx.db.query("auditLogs").collect()
    );
    expect(
      again.filter((l) => l.action === "INVOICE_DETAILS_CHANGED")
    ).toHaveLength(1);
  });

  it.each([
    { name: " " },
    { streetAddress: "x".repeat(201) },
    { town: "" },
    { postalCode: "1" },
    { vatNumber: "123" },
  ])("refuses the invalid details %o", async (override) => {
    const t = makeContext();
    await seedSale(t);
    await expect(
      as(t, BUYER).mutation(api.invoices.saveMyInvoiceDetails, {
        name: "A",
        streetAddress: "B",
        town: "C",
        postalCode: "2350",
        ...override,
      })
    ).rejects.toThrow();
  });
});

describe("numbering", () => {
  const admin = (t: Ctx) => as(t, ADMIN);

  it("is editable until the first document of the series, then locked", async () => {
    const t = makeContext();
    await seedPeople(t);
    await admin(t).mutation(api.admin.invoices.updateNumbering, {
      invoicePrefix: "AG-",
      invoiceNext: 125,
      creditPrefix: "AGC-",
      creditNext: 8,
    });
    await setSettings(t);
    const t2 = makeContext();
    await setSettings(t2);
    const { paymentId } = await seedSale(t2);
    await admin(t2).mutation(api.admin.invoices.updateNumbering, {
      invoicePrefix: "AG-",
      invoiceNext: 125,
    });
    await confirm(t2, paymentId);
    expect((await documents(t2)).map((d) => d.number)).toEqual([
      "AG-000125",
      "AG-000126",
    ]);
    const status = await admin(t2).query(
      api.admin.invoices.getInvoicingStatus,
      {}
    );
    expect(status.invoiceNumbering).toEqual({
      prefix: "AG-",
      next: 127,
      locked: true,
    });
    expect(status.creditNoteNumbering).toEqual({
      prefix: "CN-",
      next: 1,
      locked: false,
    });
    await expect(
      admin(t2).mutation(api.admin.invoices.updateNumbering, {
        invoiceNext: 1,
      })
    ).rejects.toThrow(/locked/);
    // Saving the form with unchanged locked values is fine.
    await admin(t2).mutation(api.admin.invoices.updateNumbering, {
      invoicePrefix: "AG-",
      invoiceNext: 127,
      creditNext: 3,
    });
  });

  it.each([
    { invoicePrefix: "CN-" },
    { invoicePrefix: "INV" },
    { creditPrefix: "" },
    { invoiceNext: 0 },
    { creditNext: 1.5 },
  ])("refuses %o", async (args) => {
    const t = makeContext();
    await seedPeople(t);
    await expect(
      admin(t).mutation(api.admin.invoices.updateNumbering, args)
    ).rejects.toThrow();
  });

  it("survives the dev clears, as do the documents", async () => {
    const t = makeContext();
    await issued(t);
    process.env.ALLOW_DEV_SEED = "true";
    process.env.NODE_ENV = "development";
    await as(t, ADMIN).mutation(api.seed.clearAllData, {});
    expect(await documents(t)).toHaveLength(2);
    const rows = await t.run(async (ctx) =>
      ctx.db.query("invoiceSequences").collect()
    );
    expect(rows).toMatchObject([{ series: "invoice", next: 3 }]);
  });
});

describe("credit notes and corrections", () => {
  let t: Ctx;
  let sale: Awaited<ReturnType<typeof issued>>;
  beforeEach(async () => {
    t = makeContext();
    sale = await issued(t);
  });

  const credit = (
    documentId: Id<"invoiceDocuments">,
    args: { kind: "amount" | "cancelled"; amountExVat?: number }
  ) =>
    as(t, ADMIN).mutation(api.admin.invoices.issueCreditNote, {
      documentId,
      reason: "Agreed reduction",
      ...args,
    });
  const view = (documentId: Id<"invoiceDocuments">) =>
    as(t, ADMIN).query(api.admin.invoices.getDocument, { documentId });

  it("credits part of an invoice at its rate, then the rest", async () => {
    const first = await credit(sale.buyer._id, {
      kind: "amount",
      amountExVat: 1_000,
    });
    const note = await view(first.documentId);
    expect(note).toMatchObject({
      number: "CN-000001",
      series: "credit_note",
      amountExVat: 1_000,
      vat: 150,
      total: 1_150,
      reason: "Agreed reduction",
      credits: { number: sale.buyer.number },
    });
    expect(await view(sale.buyer._id)).toMatchObject({
      status: "credited_in_part",
      total: 5_750,
      remainingExVat: 4_000,
      canCredit: true,
      canCorrect: false,
    });

    const rest = await credit(sale.buyer._id, { kind: "cancelled" });
    expect(await view(rest.documentId)).toMatchObject({
      amountExVat: 4_000,
      vat: 600,
      total: 4_600,
    });
    expect(await view(sale.buyer._id)).toMatchObject({
      status: "credited",
      canCredit: false,
    });
    await expect(
      credit(sale.buyer._id, { kind: "cancelled" })
    ).rejects.toThrow();
  });

  it("never credits more than the invoice and changes no money row", async () => {
    const money = () =>
      t.run(async (ctx) => ({
        payments: await ctx.db.query("lotPayments").collect(),
        payouts: await ctx.db.query("sellerPayouts").collect(),
        fees: await ctx.db.query("lotFees").collect(),
      }));
    const before = await money();
    await expect(
      credit(sale.buyer._id, { kind: "amount", amountExVat: 5_000.01 })
    ).rejects.toThrow();
    await expect(
      credit(sale.buyer._id, { kind: "amount", amountExVat: 0 })
    ).rejects.toThrow();
    await expect(
      credit(sale.buyer._id, { kind: "amount", amountExVat: 1.001 })
    ).rejects.toThrow();
    await expect(
      as(t, ADMIN).mutation(api.admin.invoices.issueCreditNote, {
        documentId: sale.buyer._id,
        kind: "cancelled",
        reason: "  ",
      })
    ).rejects.toThrow(/reason/i);
    await credit(sale.seller._id, { kind: "cancelled" });
    expect(await money()).toEqual(before);
  });

  it("replaces an invoice with the current details and identical lines", async () => {
    const correct = (documentId: Id<"invoiceDocuments">) =>
      as(t, ADMIN).mutation(api.admin.invoices.issueCorrectedInvoice, {
        documentId,
      });
    await expect(correct(sale.buyer._id)).rejects.toThrow(/changed/);

    await setProfile(t, BUYER, {}, { streetAddress: "5 Right Road" });
    const { documentId } = await correct(sale.buyer._id);
    const replacement = await view(documentId);
    expect(replacement).toMatchObject({
      number: "INV-000003",
      amountExVat: 5_000,
      vat: 750,
      total: 5_750,
      status: "issued",
      recipient: { streetAddress: "5 Right Road" },
      replaces: { number: sale.buyer.number },
    });
    expect(await view(sale.buyer._id)).toMatchObject({
      status: "replaced",
      replacedBy: { number: "INV-000003" },
      recipient: { streetAddress: "Thandi Nkosi street" },
      canCredit: false,
      canCorrect: false,
    });
    await expect(correct(sale.buyer._id)).rejects.toThrow();
    await expect(
      credit(sale.buyer._id, { kind: "cancelled" })
    ).rejects.toThrow();

    await credit(sale.seller._id, { kind: "amount", amountExVat: 1 });
    await setProfile(t, SELLER, { companyName: "Renamed CC" });
    await expect(correct(sale.seller._id)).rejects.toThrow(/credit/i);
  });

  it("keeps snapshots when profile and settings change", async () => {
    await setSettings(t, { ...BUSINESS, "business.legalName": "New Name" });
    await setProfile(t, BUYER, { companyName: "New Buyer Co" });
    expect(await view(sale.buyer._id)).toMatchObject({
      supplier: { legalName: "AgriBid (Pty) Ltd" },
      recipient: { name: "Thandi Nkosi" },
    });
  });

  it("lets each user read only documents addressed to them", async () => {
    const read = (user: string, documentId: string) =>
      as(t, user).query(api.invoices.getMyDocument, { documentId });
    expect(await read(BUYER, sale.buyer._id)).not.toBeNull();
    expect(await read(BUYER, sale.seller._id)).toBeNull();
    expect(await read(SELLER, sale.buyer._id)).toBeNull();
    expect(await read("stranger", sale.buyer._id)).toBeNull();
    expect(await read(BUYER, "not-an-id")).toBeNull();
    expect(
      await t.query(api.invoices.getMyDocument, { documentId: sale.buyer._id })
    ).toBeNull();
    const mine = await as(t, SELLER).query(api.invoices.getMyLotDocuments, {
      lotId: sale.lotId,
    });
    expect(mine?.documents.map((d) => d.number)).toEqual([sale.seller.number]);
    expect(
      await t.query(api.invoices.getMyLotDocuments, { lotId: sale.lotId })
    ).toBeNull();
  });

  it.each([
    () => as(t, BUYER).query(api.admin.invoices.getInvoicingStatus, {}),
    () => as(t, BUYER).query(api.admin.invoices.listDocuments, PAGE),
    () => as(t, BUYER).query(api.admin.invoices.listWaiting, PAGE),
    () => as(t, BUYER).query(api.admin.invoices.searchDocuments, { term: "a" }),
    () => view_(sale.buyer._id),
    () => as(t, BUYER).mutation(api.admin.invoices.issueWaiting, {}),
    () => as(t, BUYER).mutation(api.admin.invoices.updateNumbering, {}),
    () =>
      as(t, BUYER).mutation(api.admin.invoices.issueCorrectedInvoice, {
        documentId: sale.buyer._id,
      }),
    () =>
      as(t, BUYER).mutation(api.admin.invoices.issueCreditNote, {
        documentId: sale.buyer._id,
        kind: "cancelled",
        reason: "x",
      }),
  ])("refuses a non-admin (%#)", async (call) => {
    await expect(call()).rejects.toThrow();
  });
  const view_ = (documentId: Id<"invoiceDocuments">) =>
    as(t, BUYER).query(api.admin.invoices.getDocument, { documentId });

  it("lists and searches by number, name and payment reference", async () => {
    const list = await as(t, ADMIN).query(
      api.admin.invoices.listDocuments,
      PAGE
    );
    expect(list.page.map((r) => r.number)).toEqual([
      sale.seller.number,
      sale.buyer.number,
    ]);
    expect(list.page[1]).toMatchObject({
      recipientName: "Thandi Nkosi",
      lotNumber: 7,
      status: "issued",
    });
    const search = async (term: string) =>
      (
        await as(t, ADMIN).query(api.admin.invoices.searchDocuments, { term })
      ).rows.map((r) => r.number);
    expect(await search("inv-000001")).toEqual([sale.buyer.number]);
    expect(await search("thandi")).toEqual([sale.buyer.number]);
    expect(await search("AB-PAY01")).toHaveLength(2);
    expect(await search("  ")).toEqual([]);
    expect(await search("nobody")).toEqual([]);
  });
});

describe("unreadable profile fields", () => {
  const UNREADABLE = "AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  it("still loads the form, and saving clears the hold", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t);
    await setProfile(t, BUYER, { streetAddress: UNREADABLE });
    await confirm(t, paymentId);

    const form = await as(t, BUYER).query(api.invoices.getMyInvoiceDetails, {});
    expect(form).toMatchObject({
      name: "Thandi Nkosi",
      streetAddress: "",
      town: "Ermelo",
      missing: ["streetAddress"],
    });
    const result = await as(t, BUYER).mutation(
      api.invoices.saveMyInvoiceDetails,
      {
        name: "Thandi Nkosi",
        streetAddress: "2 New Road",
        town: "Ermelo",
        postalCode: "2350",
      }
    );
    expect(result).toEqual({ issued: 1 });
    expect(await waiting(t)).toHaveLength(0);
  });

  it("lists an unreadable saved VAT number as missing", async () => {
    const t = makeContext();
    await seedSale(t);
    await setProfile(t, BUYER, { invoiceVatNumber: UNREADABLE });
    const form = await as(t, BUYER).query(api.invoices.getMyInvoiceDetails, {});
    expect(form).toMatchObject({ vatNumber: "", missing: ["vatNumber"] });
  });
});

describe("a missing payout record", () => {
  it("holds the seller invoice instead of treating it as no commission", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t, {
      status: "confirmed",
      confirmedAt: 5,
    });
    await t.mutation(internal.invoices.processInvoice, {
      paymentId,
      role: "seller",
    });
    expect(await waiting(t)).toMatchObject([
      { role: "seller", reason: "error" },
    ]);
  });
});

describe("the mock seller signed in through Clerk", () => {
  it("is demo data by its email", async () => {
    const t = makeContext();
    await setSettings(t);
    const { paymentId } = await seedSale(t);
    await setProfile(t, SELLER, { email: "mock-seller@farm.com" });
    await confirm(t, paymentId);
    expect(await documents(t)).toHaveLength(0);
    expect(await waiting(t)).toHaveLength(0);
  });
});

describe("saving details with many waiting invoices", () => {
  it("continues past a batch of rows that stay held", async () => {
    vi.useFakeTimers();
    const t = makeContext();
    await setSettings(t);
    const { auctionId } = await seedSale(t);
    for (let i = 0; i < 35; i++) {
      const lotId = await seedLot(t, auctionId, { lotNumber: 100 + i });
      // The first 30 have no VAT rate that gives their VAT: they stay held.
      const paymentId = await seedPayment(t, lotId, {
        reference: `AB-MANY${String(i)}`,
        ...(i < 30 ? { vat: 1 } : { vatRatePct: 15 }),
      });
      await t.run(async (ctx) => {
        await ctx.db.insert("invoiceWaiting", {
          paymentId,
          lotId,
          role: "buyer",
          recipientId: BUYER,
          reason: "recipient_address_missing",
          confirmedAt: 1,
          dueAt: 2,
        });
      });
    }
    await as(t, BUYER).mutation(api.invoices.saveMyInvoiceDetails, {
      name: "Thandi Nkosi",
      streetAddress: "2 New Road",
      town: "Ermelo",
      postalCode: "2350",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await documents(t)).toHaveLength(5);
    expect(await waiting(t)).toHaveLength(30);
    vi.useRealTimers();
  });
});

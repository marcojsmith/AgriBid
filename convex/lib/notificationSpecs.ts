/**
 * The notification vocabulary: kinds, inbox categories, typed targets, the
 * historical snapshot a row keeps, and the wording, severity, link and push
 * policy of every kind (ADR 0024).
 *
 * Pure: no Convex runtime imports beyond the validators, so the schema, the
 * `notify` helper and the client-facing queries all share one source.
 */

import { v, type Infer } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { PAYMENT_CONFIRMATION_WAIT_TEXT } from "../constants";
import { formatRandToCent } from "./money";

/** Every kind of notification the app writes. */
export const notificationKindValidator = v.union(
  // Buyer: bids and won lots (inbox category "bids").
  v.literal("outbid"),
  v.literal("watchedLotClosing"),
  v.literal("watchedLotSold"),
  v.literal("watchedLotNotSold"),
  v.literal("lotWon"),
  v.literal("lotPaymentConfirmed"),
  v.literal("paymentClaimed"),
  v.literal("payByReminder"),
  v.literal("payByExtended"),
  v.literal("bidWithSeller"),
  v.literal("lotLost"),
  v.literal("bidNotSold"),
  v.literal("saleOpening"),
  v.literal("savedSearchMatch"),
  // Seller: selling (inbox category "selling").
  v.literal("reserveDecisionNeeded"),
  v.literal("lotSold"),
  v.literal("lotNotSold"),
  v.literal("lotApprovedInSale"),
  v.literal("lotReturned"),
  v.literal("sellerNewTopBid"),
  v.literal("sellerReserveMet"),
  v.literal("buyerPaid"),
  v.literal("payoutPaid"),
  // Account: deposits, registration, verification, About text, support, news.
  v.literal("depositRefunded"),
  v.literal("registrationUpdate"),
  v.literal("verificationUpdate"),
  v.literal("sellerBioRejected"),
  v.literal("supportReply"),
  v.literal("announcement"),
  // Admin tasks (inbox category "admin", a flat feed).
  v.literal("buyerPaymentClaimed"),
  v.literal("depositRefundRequested"),
  v.literal("lotReviewRequested"),
  v.literal("sellerBioReviewRequested")
);

/** A notification kind. */
export type NotificationKind = Infer<typeof notificationKindValidator>;

/** Every kind, for exhaustive tables and tests. */
export const NOTIFICATION_KINDS: readonly NotificationKind[] = [
  "outbid",
  "watchedLotClosing",
  "watchedLotSold",
  "watchedLotNotSold",
  "lotWon",
  "lotPaymentConfirmed",
  "paymentClaimed",
  "payByReminder",
  "payByExtended",
  "bidWithSeller",
  "lotLost",
  "bidNotSold",
  "saleOpening",
  "savedSearchMatch",
  "reserveDecisionNeeded",
  "lotSold",
  "lotNotSold",
  "lotApprovedInSale",
  "lotReturned",
  "sellerNewTopBid",
  "sellerReserveMet",
  "buyerPaid",
  "payoutPaid",
  "depositRefunded",
  "registrationUpdate",
  "verificationUpdate",
  "sellerBioRejected",
  "supportReply",
  "announcement",
  "buyerPaymentClaimed",
  "depositRefundRequested",
  "lotReviewRequested",
  "sellerBioReviewRequested",
];

/** The inbox filters a notification belongs to. */
export const notificationCategoryValidator = v.union(
  v.literal("bids"),
  v.literal("selling"),
  v.literal("account"),
  v.literal("admin")
);

/** An inbox category. */
export type NotificationCategory = Infer<typeof notificationCategoryValidator>;

/** Severity/tone, as the in-app icon shows it. */
export type NotificationSeverity = "info" | "success" | "warning" | "error";

/**
 * What a row points at. Resolved at read time, so the inbox shows the current
 * state of the lot, payment, deposit, review, payout, bio, ticket or sale.
 */
export const notificationTargetValidator = v.union(
  v.object({ type: v.literal("lot"), lotId: v.id("lots") }),
  v.object({
    type: v.literal("payment"),
    paymentId: v.id("lotPayments"),
    lotId: v.id("lots"),
  }),
  v.object({
    type: v.literal("deposit"),
    depositId: v.id("registrationDeposits"),
  }),
  v.object({ type: v.literal("lotReview"), lotId: v.id("lots") }),
  v.object({
    type: v.literal("payout"),
    payoutId: v.id("sellerPayouts"),
    lotId: v.id("lots"),
  }),
  v.object({ type: v.literal("sellerBio"), userId: v.string() }),
  v.object({
    type: v.literal("supportTicket"),
    ticketId: v.id("supportTickets"),
  }),
  v.object({ type: v.literal("sale"), auctionId: v.id("auctions") }),
  v.object({ type: v.literal("registration") })
);

/** A typed target. */
export type NotificationTarget = Infer<typeof notificationTargetValidator>;

/**
 * The historical values a row keeps so it still reads correctly after the
 * source record changes or goes. Bank details, collection addresses and
 * phone numbers are never stored here (ADR 0024).
 */
export const notificationSnapshotValidator = v.object({
  /** Lot title at the time of the event. */
  lotTitle: v.optional(v.string()),
  lotNumber: v.optional(v.number()),
  /** Whole rand, or rand with cents for a payout. */
  amount: v.optional(v.number()),
  /** Sale name at the time of the event. */
  saleName: v.optional(v.string()),
  /** Return reason, not-sold reason or About-text rejection reason. */
  reason: v.optional(v.string()),
  /** Payment, deposit or transfer reference (never a bank account number). */
  reference: v.optional(v.string()),
  /** Pay-by deadline (ms). */
  payBy: v.optional(v.number()),
  /** Closing time of the lot (ms). */
  closesAt: v.optional(v.number()),
  /**
   * When a pay-by payment is due, as the title says it: "today", "tomorrow"
   * or the weekday name (SAST).
   */
  dueLabel: v.optional(v.string()),
  /** Deadline for the seller to decide on a top bid below reserve (ms). */
  decideBy: v.optional(v.number()),
  /** Support ticket subject. */
  subject: v.optional(v.string()),
  /** Name of the saved search that matched, and how many lots of the sale. */
  searchName: v.optional(v.string()),
  count: v.optional(v.number()),
});

/** The historical values a row keeps. */
export type NotificationSnapshot = Infer<typeof notificationSnapshotValidator>;

/** The inbox category a kind belongs to. */
const CATEGORY: Record<NotificationKind, NotificationCategory> = {
  outbid: "bids",
  watchedLotClosing: "bids",
  watchedLotSold: "bids",
  watchedLotNotSold: "bids",
  lotWon: "bids",
  lotPaymentConfirmed: "bids",
  paymentClaimed: "bids",
  payByReminder: "bids",
  payByExtended: "bids",
  bidWithSeller: "bids",
  lotLost: "bids",
  bidNotSold: "bids",
  saleOpening: "bids",
  savedSearchMatch: "bids",
  reserveDecisionNeeded: "selling",
  lotSold: "selling",
  lotNotSold: "selling",
  lotApprovedInSale: "selling",
  lotReturned: "selling",
  sellerNewTopBid: "selling",
  sellerReserveMet: "selling",
  buyerPaid: "selling",
  payoutPaid: "selling",
  depositRefunded: "account",
  registrationUpdate: "account",
  verificationUpdate: "account",
  sellerBioRejected: "account",
  supportReply: "account",
  announcement: "account",
  buyerPaymentClaimed: "admin",
  depositRefundRequested: "admin",
  lotReviewRequested: "admin",
  sellerBioReviewRequested: "admin",
};

/**
 * The inbox category of a kind.
 * @param kind
 * @returns The inbox category of the kind.
 */
export function categoryOf(kind: NotificationKind): NotificationCategory {
  return CATEGORY[kind];
}

/** Which user switch (Account, Notifications) allows a kind's push. */
export type PushPolicy =
  "watchedLots" | "lotsWon" | "anySupportSwitch" | "inAppOnly";

/** Push policy: only the kinds the existing preferences already push. */
const PUSH_POLICY: Record<NotificationKind, PushPolicy> = {
  outbid: "watchedLots",
  watchedLotClosing: "watchedLots",
  watchedLotSold: "watchedLots",
  watchedLotNotSold: "watchedLots",
  lotWon: "lotsWon",
  lotPaymentConfirmed: "lotsWon",
  paymentClaimed: "inAppOnly",
  payByReminder: "lotsWon",
  payByExtended: "lotsWon",
  supportReply: "anySupportSwitch",
  saleOpening: "inAppOnly",
  savedSearchMatch: "inAppOnly",
  bidWithSeller: "inAppOnly",
  lotLost: "inAppOnly",
  bidNotSold: "inAppOnly",
  reserveDecisionNeeded: "inAppOnly",
  lotSold: "inAppOnly",
  lotNotSold: "inAppOnly",
  lotApprovedInSale: "inAppOnly",
  lotReturned: "inAppOnly",
  sellerNewTopBid: "inAppOnly",
  sellerReserveMet: "inAppOnly",
  buyerPaid: "inAppOnly",
  payoutPaid: "inAppOnly",
  depositRefunded: "inAppOnly",
  registrationUpdate: "inAppOnly",
  verificationUpdate: "inAppOnly",
  sellerBioRejected: "inAppOnly",
  announcement: "inAppOnly",
  buyerPaymentClaimed: "inAppOnly",
  depositRefundRequested: "inAppOnly",
  lotReviewRequested: "inAppOnly",
  sellerBioReviewRequested: "inAppOnly",
};

/**
 * The push policy of a kind.
 * @param kind
 * @returns The push policy of the kind.
 */
export function pushPolicyOf(kind: NotificationKind): PushPolicy {
  return PUSH_POLICY[kind];
}

/** Default severity of a kind. */
const SEVERITY: Record<NotificationKind, NotificationSeverity | "support"> = {
  outbid: "info",
  watchedLotClosing: "info",
  watchedLotSold: "info",
  watchedLotNotSold: "info",
  lotWon: "success",
  lotPaymentConfirmed: "success",
  paymentClaimed: "info",
  payByReminder: "warning",
  payByExtended: "info",
  bidWithSeller: "info",
  lotLost: "info",
  bidNotSold: "info",
  saleOpening: "info",
  savedSearchMatch: "info",
  reserveDecisionNeeded: "warning",
  lotSold: "success",
  lotNotSold: "info",
  lotApprovedInSale: "success",
  lotReturned: "warning",
  sellerNewTopBid: "info",
  sellerReserveMet: "success",
  buyerPaid: "success",
  payoutPaid: "success",
  depositRefunded: "info",
  registrationUpdate: "info",
  verificationUpdate: "info",
  sellerBioRejected: "warning",
  supportReply: "support",
  announcement: "info",
  buyerPaymentClaimed: "info",
  depositRefundRequested: "info",
  lotReviewRequested: "info",
  sellerBioReviewRequested: "info",
};

/**
 * Severity of a kind; a support reply keeps its own icon.
 * @param kind
 * @returns The severity of the kind; a support reply keeps its own icon.
 */
export function severityOf(
  kind: NotificationKind
): NotificationSeverity | "support_reply" {
  const severity = SEVERITY[kind];
  return severity === "support" ? "support_reply" : severity;
}

/**
 * The lot's label without its title, e.g. `Lot 4` or "your lot".
 * @param snapshot
 * @returns The label, e.g. `Lot 4`, or "your lot".
 */
function lotShortLabel(snapshot: NotificationSnapshot): string {
  return snapshot.lotNumber === undefined
    ? "your lot"
    : `Lot ${String(snapshot.lotNumber)}`;
}

/**
 * The lot's title, falling back to a neutral word.
 * @param snapshot
 * @returns The title, or a neutral word when the snapshot has none.
 */
function lotTitleOf(snapshot: NotificationSnapshot): string {
  return snapshot.lotTitle ?? "This lot";
}

/**
 * Whole-rand amount in notification text, e.g. `R 428 000`.
 * @param amount
 * @returns The whole-rand amount, e.g. `R 428 000`.
 */
export function formatNotificationRand(amount: number): string {
  const digits = String(Math.round(amount));
  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end));
  }
  return `R\u00a0${groups.join("\u00a0")}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/**
 * Formats a deadline for a notification in SAST, e.g. `Thu 26 Nov, 11:00`.
 *
 * @param ms - Epoch milliseconds
 * @returns The text
 */
export function formatPayBy(ms: number): string {
  const d = new Date(ms + SAST_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${WEEKDAYS[d.getUTCDay()]} ${String(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]}, ${hh}:${mm}`;
}

/**
 * A deadline's day without its time, in SAST, e.g. `Thu 26 Nov`.
 *
 * @param ms - Epoch milliseconds
 * @returns The text
 */
export function formatPayByDay(ms: number): string {
  return formatPayBy(ms).split(",")[0] ?? "";
}

/**
 * The pay-by lock-screen text: the lot and the deadline, with no rand amount
 * (owner decision D-1). The in-app row keeps the amount.
 *
 * @param snapshot - The pay-by snapshot (lot title, due label and pay-by time)
 * @returns The push body, for example "Payment due today · JCB 3CX. Pay by Tue 1 Dec."
 */
export function payByPushBody(snapshot: NotificationSnapshot): string {
  const due = snapshot.dueLabel ?? "tomorrow";
  return `Payment due ${due} · ${lotTitleOf(snapshot)}. Pay by ${formatPayByDay(snapshot.payBy ?? 0)}.`;
}

/**
 * The extension lock-screen text: the lot and the new day, with no rand amount
 * (owner decision D-1).
 *
 * @param snapshot - The extension snapshot (lot number and pay-by time)
 * @returns The push body, for example "Lot 4: you now have until Wed 30 Dec to pay."
 */
export function payByExtendedPushBody(snapshot: NotificationSnapshot): string {
  const lot =
    snapshot.lotNumber === undefined
      ? "Your lot"
      : `Lot ${String(snapshot.lotNumber)}`;
  return `${lot}: you now have until ${formatPayByDay(snapshot.payBy ?? 0)} to pay.`;
}

/**
 * Formats a timestamp as `HH:mm` in South African time.
 *
 * @param ms - Epoch milliseconds
 * @returns The 24-hour time, zero-padded
 */
export function formatSastTime(ms: number): string {
  const d = new Date(ms + SAST_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** The default title and message of a kind, built from its snapshot. */
export interface NotificationText {
  title: string;
  message: string;
}

/**
 * The default title and message of a kind, built from the snapshot. The same
 * text is the in-app row and the push, so they always match.
 *
 * Kinds whose wording depends on the event (registration, verification,
 * announcements, the bid-with-seller variant) are written with explicit
 * overrides at the call site instead.
 *
 * @param kind - The kind
 * @param snapshot - The historical values of the event
 * @returns The title and message
 */
export function defaultTextFor(
  kind: NotificationKind,
  snapshot: NotificationSnapshot
): NotificationText {
  const lot = lotTitleOf(snapshot);
  const amount = formatNotificationRand(snapshot.amount ?? 0);
  switch (kind) {
    case "outbid":
      return {
        title: "You've been outbid",
        message: `${lot}: the bid is now ${amount}. Tap to bid again.`,
      };
    case "watchedLotClosing":
      return {
        title: "Closing in 1 hour",
        message: `${lot} closes at ${formatSastTime(snapshot.closesAt ?? 0)}. Tap to see the lot.`,
      };
    case "watchedLotSold":
      return { title: "Lot sold", message: `${lot} sold.` };
    case "watchedLotNotSold":
      return { title: "Lot not sold", message: `${lot} did not sell.` };
    case "lotWon": {
      const label =
        snapshot.lotNumber === undefined
          ? lot
          : `Lot ${String(snapshot.lotNumber)} ${lot}`;
      return {
        title: "You won this lot",
        message: `You won ${label}. Pay ${amount} by ${formatPayByDay(snapshot.payBy ?? 0)}.`,
      };
    }
    case "paymentClaimed":
      return {
        title: "Payment claimed",
        message: `We're checking your payment for ${lotShortLabel(snapshot)}. ${PAYMENT_CONFIRMATION_WAIT_TEXT}`,
      };
    case "lotPaymentConfirmed":
      return {
        title: "Payment received",
        message: `Payment received for ${lotShortLabel(snapshot)}. Collection details are in My bids.`,
      };
    case "payByReminder":
      return {
        title: `Payment due ${snapshot.dueLabel ?? "tomorrow"}`,
        message: `Pay ${amount} for ${lotShortLabel(snapshot)} by ${formatPayByDay(snapshot.payBy ?? 0)}.`,
      };
    case "payByExtended":
      return {
        title: "You have more time to pay",
        message: `Pay ${amount} for ${lotShortLabel(snapshot)} by ${formatPayByDay(snapshot.payBy ?? 0)}.`,
      };
    case "bidWithSeller":
      return {
        title: "Your bid is with the seller",
        message: `${lot} closed below the seller's reserve. Your bid of ${amount} is with the seller, who has 48 hours to accept it.`,
      };
    case "lotLost":
      return {
        title: "You didn't win this lot",
        message:
          snapshot.amount === undefined
            ? `${lot} sold.`
            : `${lot} sold for ${amount}.`,
      };
    case "bidNotSold":
      return {
        title: "Not sold",
        message: `${lot} was not sold${snapshot.reason === undefined ? "" : `: ${snapshot.reason}`}.`,
      };
    case "saleOpening":
      return {
        title: `${snapshot.saleName ?? "A sale"} is open`,
        message: "Bidding has started. Tap to see the lots.",
      };
    case "savedSearchMatch": {
      const count = snapshot.count ?? 1;
      return {
        title: `${String(count)} ${count === 1 ? "lot matches" : "lots match"} “${snapshot.searchName ?? "your search"}”`,
        message: `In ${snapshot.saleName ?? "a sale"}. Tap to see the sale.`,
      };
    }
    case "reserveDecisionNeeded":
      return {
        title: "Decide on the top bid",
        message: `Reserve not met. Top bid ${amount}.${snapshot.decideBy === undefined ? "" : ` Decide by ${formatPayBy(snapshot.decideBy)}.`}`,
      };
    case "lotSold":
      return {
        title: "Lot sold",
        message: `${lot} sold for ${amount}.`,
      };
    case "lotNotSold":
      return {
        title: "Lot not sold",
        message: `${lot} was not sold${snapshot.reason === undefined ? "" : `: ${snapshot.reason}`}.`,
      };
    case "lotApprovedInSale":
      return {
        title: "Lot approved and in a sale",
        message: `${lot} is in ${snapshot.saleName ?? "a sale"}.`,
      };
    case "lotReturned":
      return {
        title: "Not approved",
        message: `${lot} was not approved: ${snapshot.reason ?? ""}`,
      };
    case "sellerNewTopBid":
      return {
        title: "New top bid",
        message: `${lot}: the top bid is now ${amount}.`,
      };
    case "sellerReserveMet":
      return {
        title: "Reserve met",
        message: `${lot} has reached its reserve. Top bid ${amount}.`,
      };
    case "buyerPaid":
      return {
        title: "Buyer paid",
        message: `${lot} is paid. Ready to arrange collection.`,
      };
    case "payoutPaid":
      return {
        title: "Payout paid",
        message: `We paid you ${formatRandToCent(snapshot.amount ?? 0)} for ${lot}. Reference ${snapshot.reference ?? ""}.`,
      };
    case "depositRefunded":
      return {
        title: "Deposit refunded",
        message: `We've refunded ${amount} to the account you paid from.`,
      };
    case "sellerBioRejected":
      return {
        title: "About text not approved",
        message: `Your About text wasn't approved: ${snapshot.reason ?? ""}`,
      };
    case "supportReply":
      return {
        title: `AgriBid replied: ${snapshot.subject ?? "your ticket"}`,
        message: "Open My tickets to read the reply.",
      };
    case "buyerPaymentClaimed":
      return {
        title: "Buyer says they've paid",
        message: `Check the EFT for ${snapshot.reference ?? "this payment"}.`,
      };
    case "depositRefundRequested":
      return {
        title: "Deposit refund requested",
        message: `Deposit ${snapshot.reference ?? ""} (${amount}) was requested back.`,
      };
    case "lotReviewRequested":
      return {
        title: "New lot to review",
        message: `${lot} was sent for approval.`,
      };
    case "sellerBioReviewRequested":
      return {
        title: "Seller bio to approve",
        message: "An About text is waiting for review.",
      };
    case "registrationUpdate":
    case "verificationUpdate":
    case "announcement":
      return { title: "Update", message: "" };
  }
}

const BUYER_PAYMENT_KINDS = [
  "lotWon",
  "lotPaymentConfirmed",
  "payByReminder",
  "payByExtended",
  "paymentClaimed",
] as const satisfies readonly NotificationKind[];

/**
 * Checks whether a notice is for the buyer's payment on a won lot.
 *
 * @param kind - The stored kind, if present
 * @returns Whether it is a buyer payment notice
 */
export function isBuyerPaymentKind(
  kind: NotificationKind | undefined
): kind is (typeof BUYER_PAYMENT_KINDS)[number] {
  return BUYER_PAYMENT_KINDS.some((paymentKind) => paymentKind === kind);
}

/**
 * Opens My Bids on Won, optionally placing one of the buyer's lots first.
 *
 * @param lotId - The lot associated with the payment, if available
 * @returns The path to the Won tab
 */
export function buyerPaymentLink(lotId?: Id<"lots">): string {
  const won = "/dashboard/bids?tab=won";
  return lotId === undefined ? won : `${won}&lot=${encodeURIComponent(lotId)}`;
}

/**
 * The link stored on the notice and used for its push. In-app actions can
 * override it once the viewer and current target state are known.
 *
 * @param kind - The kind
 * @param target - The row's target, when it has one
 * @returns An in-app path
 */
export function defaultLinkFor(
  kind: NotificationKind,
  target: NotificationTarget | undefined
): string {
  if (isBuyerPaymentKind(kind)) {
    return buyerPaymentLink(
      target?.type === "payment" ? target.lotId : undefined
    );
  }
  const lotPath =
    target !== undefined && "lotId" in target
      ? `/auction/${String(target.lotId)}`
      : "/dashboard/listings";
  switch (kind) {
    case "outbid":
    case "watchedLotClosing":
    case "watchedLotSold":
    case "watchedLotNotSold":
    case "bidWithSeller":
    case "lotLost":
    case "bidNotSold":
    case "reserveDecisionNeeded":
    case "lotSold":
    case "lotNotSold":
      return lotPath;
    case "lotApprovedInSale":
    case "lotReturned":
    case "sellerNewTopBid":
    case "sellerReserveMet":
      return "/dashboard/listings";
    case "buyerPaid":
    case "payoutPaid":
      return target !== undefined && "lotId" in target
        ? `/dashboard/listings/${String(target.lotId)}/sale`
        : "/dashboard/listings";
    case "saleOpening":
    case "savedSearchMatch":
      return target?.type === "sale"
        ? `/auctions/${String(target.auctionId)}`
        : "/auctions";
    case "depositRefunded":
      return "/account";
    case "registrationUpdate":
    case "verificationUpdate":
      return "/kyc";
    case "sellerBioRejected":
      return "/account/seller";
    case "supportReply":
      return target?.type === "supportTicket"
        ? `/support/tickets/${String(target.ticketId)}`
        : "/support";
    case "buyerPaymentClaimed":
      return "/admin/payments";
    case "depositRefundRequested":
      return "/admin/deposits";
    case "lotReviewRequested":
      return "/admin/lots";
    case "sellerBioReviewRequested":
      return "/admin/seller-bios";
    case "announcement":
      return "/";
  }
}

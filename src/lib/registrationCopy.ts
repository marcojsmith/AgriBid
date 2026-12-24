/**
 * Registration copy and routing: pure mappings from the `getMyRegistration`
 * data to the step a buyer belongs on, the progress label, the status page
 * rows, banners and notes. Keeping them here keeps the pages thin and lets
 * every wording rule be unit-tested.
 */

import type { FunctionReturnType } from "convex/server";
import type { api } from "convex/_generated/api";

import { DEPOSIT_CONFIRMATION_WAIT_TEXT } from "../../convex/constants";
import type { RegDocKind } from "../../convex/lib/registration";
import { formatRand } from "./currency";
import { formatSastDate } from "./dates";

/** The signed-in buyer's registration, as `getMyRegistration` returns it. */
export type Registration = NonNullable<
  FunctionReturnType<typeof api.registration.getMyRegistration>
>;

/** How long the document check takes, as promised to buyers. */
export const REVIEW_TIME_TEXT = "2 business days";

/** Shown to a buyer who says they paid the deposit and is waiting for us. */
export const DEPOSIT_CHECKING_TEXT = `We're checking your deposit payment. ${DEPOSIT_CONFIRMATION_WAIT_TEXT}`;

/** For a need list with no deposit line, such as a seller's. */
export const NO_DEPOSIT = { enabled: false, amount: 0 };

/**
 * What a buyer needs before they start, one short line each.
 *
 * @param deposit - The deposit setting
 * @param deposit.enabled - Whether a deposit is required
 * @param deposit.amount - The amount in rand
 * @returns The documents, plus the deposit when it is on
 */
export function needItems(deposit: {
  enabled: boolean;
  amount: number;
}): string[] {
  const items = [
    "Your ID or passport",
    "Proof of address, not older than 3 months",
  ];
  if (deposit.enabled) {
    items.push(
      `${formatRand(deposit.amount)} deposit. It counts towards payment if you win, and can be refunded on request`
    );
  }
  return items;
}

/**
 * Why "Next" is disabled on a document step.
 *
 * @param missing - The empty slots, at least one
 * @returns For example "To continue, add your ID front and ID back."
 */
export function missingDocumentsText(missing: readonly RegDocKind[]): string {
  const names = missing.map((kind) =>
    kind === "id_front" || kind === "id_back"
      ? KIND_TITLES[kind]
      : KIND_TITLES[kind].toLowerCase()
  );
  return `To continue, add your ${names.join(" and ")}.`;
}

/** A step of the registration flow. */
export type RegStep = "details" | "id" | "address" | "deposit";

/** Where a link on the status page goes. */
export type StatusAction =
  | {
      label: string;
      step: RegStep;
      /** Open the step in replace mode (the rejected document's slot is empty). */
      replace?: boolean;
      command?: undefined;
    }
  | {
      label: string;
      /** Take back the buyer's deposit refund request. */
      command: "cancel_refund";
    }
  | {
      label: string;
      /** Open the deposit page, where a refund is asked for. */
      command: "deposit_page";
    };

/** One row of the status page. */
export interface StatusRowData {
  key: string;
  title: string;
  sub: string;
  tone: "ok" | "pending" | "bad" | "neutral";
  action?: StatusAction;
}

/** A banner on the status page. */
export interface StatusBanner {
  kind: "ok" | "warn" | "info";
  text: string;
}

/** A rejected document with the reviewer's reason. */
export interface RejectedDocument {
  kind: RegDocKind;
  title: string;
  reason: string;
  reviewedAt: number | undefined;
}

const ID_KINDS: Record<"sa_id" | "passport", RegDocKind[]> = {
  sa_id: ["id_front", "id_back"],
  passport: ["passport_photo"],
};

const KIND_TITLES: Record<RegDocKind, string> = {
  id_front: "ID front",
  id_back: "ID back",
  passport_photo: "Passport photo page",
  proof_of_address: "Proof of address",
};

/**
 * Accepts only a same-origin relative path: one leading "/", no second "/" or
 * "\", no backslash, whitespace or control character anywhere (browsers strip
 * tabs and newlines, so "/\t/evil.com" would become "//evil.com"), and a URL
 * parse that stays on the same host.
 *
 * @param url - The candidate callback URL
 * @returns The path, or null when it is not safe
 */
export function safeCallbackPath(
  url: string | null | undefined
): string | null {
  if (!url?.startsWith("/")) return null;
  if (url.startsWith("//")) return null;
  for (const char of url) {
    const code = char.charCodeAt(0);
    if (char === "\\" || code <= 0x20 || code === 0x7f) return null;
  }
  try {
    const parsed = new URL(url, "https://agribid.invalid");
    if (parsed.origin !== "https://agribid.invalid") return null;
  } catch {
    return null;
  }
  return url;
}

/**
 * Where the registration flow itself returns to. A return path under
 * `/register` would lead back into the flow, so it is unwrapped to the path
 * nested inside it.
 *
 * @param url - The candidate callback URL
 * @returns A safe path outside `/register`, or null
 */
export function registrationReturnPath(
  url: string | null | undefined
): string | null {
  let path = safeCallbackPath(url);
  // Each nested path is shorter than the one holding it, so this ends.
  while (path) {
    const { pathname, searchParams } = new URL(path, "https://agribid.invalid");
    if (pathname !== "/register" && !pathname.startsWith("/register/")) break;
    path = safeCallbackPath(searchParams.get("callbackUrl"));
  }
  return path;
}

/**
 * Whether the caller is registering in order to sell: selling needs the ID
 * check but no deposit.
 *
 * @param path - A safe return path, or null
 * @returns True for `/sell` and the pages under it
 */
export function isSellPath(path: string | null): boolean {
  if (!path) return false;
  const { pathname } = new URL(path, "https://agribid.invalid");
  return pathname === "/sell" || pathname.startsWith("/sell/");
}

/** Deposit states with money behind them: shown whatever the buyer came for. */
const DEPOSIT_ON_RECORD = new Set([
  "paid_claimed",
  "received",
  "refund_requested",
]);

/**
 * The registration as the flow should show it for a return path. Selling needs
 * no deposit, so someone on their way to sell sees it as switched off, unless
 * they have paid (or said they paid) one. Display and routing only: bid
 * eligibility is the server's.
 *
 * @param registration - The buyer's registration
 * @param returnPath - A safe return path, or null
 * @returns The registration, with the deposit step left out for a seller
 */
export function forReturnPath(
  registration: Registration,
  returnPath: string | null
): Registration {
  const status = registration.deposit?.status;
  if (!isSellPath(returnPath) || (status && DEPOSIT_ON_RECORD.has(status))) {
    return registration;
  }
  const { depositSettings } = registration;
  return {
    ...registration,
    depositSettings: { ...depositSettings, enabled: false },
  };
}

/**
 * Builds a registration path, carrying the callback URL (and replace mode).
 *
 * @param step - The step, or "" for the index
 * @param options - Query options
 * @param options.callbackUrl - The page to return to, already safe or null
 * @param options.replace - Open the step in replace mode
 * @returns For example `/register/id?callbackUrl=%2Fauction%2Fabc`
 */
export function registerPath(
  step: RegStep | "status" | "",
  options: { callbackUrl?: string | null; replace?: boolean } = {}
): string {
  const params = new URLSearchParams();
  const callback = registrationReturnPath(options.callbackUrl);
  if (callback) params.set("callbackUrl", callback);
  if (options.replace) params.set("replace", "1");
  const query = params.toString();
  return `/register${step === "" ? "" : `/${step}`}${query ? `?${query}` : ""}`;
}

/**
 * The first incomplete step, or the status page once submitted.
 *
 * @param registration - The buyer's registration
 * @returns The step to land on
 */
export function entryStep(registration: Registration): RegStep | "status" {
  const { eligibility } = registration;
  if (eligibility.kind !== "incomplete") return "status";
  return eligibility.step === 1
    ? "details"
    : eligibility.step === 2
      ? "id"
      : "address";
}

/**
 * The name of the ID step: "ID" for an SA ID, "Passport" for a passport.
 *
 * @param idType - The chosen ID type
 * @returns The label
 */
export function idLabel(idType: "sa_id" | "passport" | undefined): string {
  return idType === "passport" ? "Passport" : "ID";
}

/**
 * The progress indicator for a step.
 *
 * @param step - The step
 * @param registration - The buyer's registration
 * @returns Step number, total (3 without a deposit, 4 with) and label
 */
export function stepProgress(
  step: RegStep,
  registration: Registration
): { step: number; total: 3 | 4; label: string } {
  const total = registration.depositSettings.enabled ? 4 : 3;
  switch (step) {
    case "details":
      return { step: 1, total, label: "Details" };
    case "id":
      return { step: 2, total, label: idLabel(registration.details.idType) };
    case "address":
      return { step: 3, total, label: "Address" };
    case "deposit":
      return { step: 4, total: 4, label: "Deposit" };
  }
}

/**
 * The document kinds that make up the ID step for an ID type.
 *
 * @param idType - The chosen ID type
 * @returns One kind for a passport, two for an SA ID
 */
export function idKinds(
  idType: "sa_id" | "passport" | undefined
): RegDocKind[] {
  return ID_KINDS[idType === "passport" ? "passport" : "sa_id"];
}

/**
 * The display name of a document kind.
 *
 * @param kind - The kind
 * @returns For example "ID front"
 */
export function kindTitle(kind: RegDocKind): string {
  return KIND_TITLES[kind];
}

/**
 * Rolls the documents of one step up into a single row.
 *
 * @param title - The row title
 * @param step - The step to open from "Replace"
 * @param kinds - The kinds the row covers
 * @param registration - The buyer's registration
 * @returns The row
 */
function documentRow(
  title: string,
  step: "id" | "address",
  kinds: RegDocKind[],
  registration: Registration
): StatusRowData {
  const docs = kinds.map((kind) =>
    registration.documents.find((doc) => doc.kind === kind)
  );
  const key = step === "id" ? "id" : "proof_of_address";
  if (docs.some((doc) => doc?.status === "rejected")) {
    return {
      key,
      title,
      sub: "Needs replacing",
      tone: "bad",
      action: { label: "Replace", step, replace: true },
    };
  }
  if (docs.some((doc) => doc === undefined)) {
    return { key, title, sub: "Not uploaded", tone: "neutral" };
  }
  return docs.every((doc) => doc?.status === "approved")
    ? { key, title, sub: "Approved", tone: "ok" }
    : { key, title, sub: "Under review", tone: "pending" };
}

/**
 * The rows of the "Your registration" list.
 *
 * @param registration - The buyer's registration
 * @param selling - Whether the buyer came to register for selling
 * @returns Details, ID or passport, proof of address, and relevant deposit information
 */
export function buildStatusRows(
  registration: Registration,
  selling = false
): StatusRowData[] {
  const rows: StatusRowData[] = [
    { key: "details", title: "Your details", sub: "Saved", tone: "ok" },
    documentRow(
      idLabel(registration.details.idType),
      "id",
      idKinds(registration.details.idType),
      registration
    ),
    documentRow(
      "Proof of address",
      "address",
      ["proof_of_address"],
      registration
    ),
  ];

  const { depositSettings, deposit } = registration;
  const showDeposit =
    depositSettings.enabled &&
    (!selling || (deposit && DEPOSIT_ON_RECORD.has(deposit.status)));
  if (showDeposit || deposit?.status === "paid_claimed") {
    const amount = formatRand(deposit?.amount ?? depositSettings.amount);
    if (deposit?.status === "refund_requested") {
      rows.push({
        key: "deposit",
        title: "Deposit",
        sub: `${amount} · Refund requested`,
        tone: "neutral",
        action: { label: "Cancel request", command: "cancel_refund" },
      });
    } else if (deposit?.status === "received") {
      rows.push({
        key: "deposit",
        title: "Deposit",
        sub:
          deposit.receivedAt === undefined
            ? `${amount} received`
            : `${amount} received ${formatSastDate(deposit.receivedAt)}`,
        tone: "ok",
        action: { label: "Deposit details", command: "deposit_page" },
      });
    } else if (deposit?.status === "paid_claimed") {
      rows.push({
        key: "deposit",
        title: "Deposit",
        sub: `${amount} · payment being checked`,
        tone: "neutral",
      });
    } else {
      rows.push({
        key: "deposit",
        title: "Deposit",
        sub: `${amount} · needed to bid, not yet received`,
        tone: "neutral",
        action: { label: "Pay now", step: "deposit" },
      });
    }
  } else if (!depositSettings.enabled && deposit?.status === "awaiting") {
    rows.push({
      key: "deposit",
      title: "Deposit",
      sub: "No deposit required",
      tone: "neutral",
      action: { label: "Report a payment", step: "deposit" },
    });
  }
  return rows;
}

/**
 * Whether the documents are approved, whatever the deposit's state. A
 * suspended account reads as not approved.
 *
 * @param eligibility - Where the buyer stands
 * @returns True once verified
 */
export function isApproved(eligibility: Registration["eligibility"]): boolean {
  return (
    eligibility.kind === "ok" ||
    eligibility.kind === "deposit_due" ||
    eligibility.kind === "refund_requested"
  );
}

/**
 * The banners at the top of the status page.
 *
 * @param registration - The buyer's registration
 * @param selling - Whether they are on their way to sell
 * @returns The banners; a claimed deposit adds how long confirming it takes
 */
export function buildStatusBanners(
  registration: Registration,
  selling = false
): StatusBanner[] {
  const { eligibility, submittedAt, deposit, depositSettings } = registration;
  const depositClaimed =
    deposit?.status === "paid_claimed" && depositSettings.enabled;
  // Selling needs approved documents from registration, never a deposit.
  if (selling && isApproved(eligibility)) {
    return [
      {
        kind: "ok",
        text: "Your documents are approved. You don't need a deposit to sell.",
      },
    ];
  }
  switch (eligibility.kind) {
    case "ok":
      return [{ kind: "ok", text: "You can bid" }];
    case "needs_replacing":
      return [
        {
          kind: "warn",
          text:
            eligibility.count === 1
              ? "One document needs replacing"
              : `${String(eligibility.count)} documents need replacing`,
        },
      ];
    case "under_review":
      return [
        ...(depositClaimed
          ? [{ kind: "info" as const, text: DEPOSIT_CHECKING_TEXT }]
          : []),
        eligibility.depositReceived
          ? { kind: "ok", text: "Deposit received" }
          : {
              kind: "info",
              text:
                submittedAt === undefined
                  ? `Documents sent. We check them within ${REVIEW_TIME_TEXT}.`
                  : `Documents sent ${formatSastDate(submittedAt)}. We check them within ${REVIEW_TIME_TEXT}.`,
            },
      ];
    case "deposit_due":
      return [
        {
          kind: "info",
          text: depositClaimed
            ? DEPOSIT_CHECKING_TEXT
            : `Pay your ${formatRand(eligibility.amount)} deposit to bid.`,
        },
      ];
    case "refund_requested":
      return [
        {
          kind: "info",
          text: "You asked for your deposit back. Cancel the request to bid.",
        },
      ];
    case "suspended":
      return [
        {
          kind: "warn",
          text: "Your account is suspended. You can't bid or send lots.",
        },
      ];
    case "incomplete":
      return [];
  }
}

/**
 * The line under the rows while the registration is being checked.
 *
 * @param registration - The buyer's registration
 * @returns The note, or null when nothing is pending
 */
export function statusFootnote(registration: Registration): string | null {
  const { eligibility } = registration;
  if (eligibility.kind !== "under_review") return null;
  return eligibility.depositReceived
    ? "Bidding opens when your documents are approved."
    : "We notify you when it's done.";
}

/**
 * The rejected documents with the reviewer's reasons.
 *
 * @param registration - The buyer's registration
 * @returns One entry per rejected document
 */
export function rejectedDocuments(
  registration: Registration
): RejectedDocument[] {
  return registration.documents
    .filter((doc) => doc.status === "rejected")
    .map((doc) => ({
      kind: doc.kind,
      title: kindTitle(doc.kind),
      reason:
        doc.rejectionReason ??
        "This document couldn't be accepted. Replace it.",
      reviewedAt: doc.reviewedAt,
    }));
}

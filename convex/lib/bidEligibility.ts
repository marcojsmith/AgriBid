/**
 * Bid eligibility: what stands between a signed-in user and placing a bid.
 *
 * This module is pure (types, a validator and {@link computeBidEligibility}) so
 * `src/` can import it. The database-backed parts live in `bidGuard.ts`.
 */

import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";

/** The slice of a profile that decides bid eligibility. */
export type EligibilityProfile = Pick<
  Doc<"profiles">,
  | "isVerified"
  | "kycStatus"
  | "idType"
  | "fullName"
  | "phoneNumber"
  | "idNumber"
  | "passportNumber"
  | "countryOfIssue"
  | "streetAddress"
  | "town"
  | "postalCode"
  | "registrationSubmittedAt"
>;

/** The slice of a registration document that decides bid eligibility. */
export type EligibilityDocument = Pick<
  Doc<"registrationDocuments">,
  "kind" | "status"
>;

/** Where a user stands on the way to bidding. */
export type BidEligibility =
  | { kind: "ok" }
  | { kind: "incomplete"; step: 1 | 2 | 3; totalSteps: 3 | 4 }
  | { kind: "under_review"; depositReceived: boolean }
  | { kind: "needs_replacing"; count: number }
  /** `claimed`: the buyer says they paid; bidding stays shut until received. */
  | { kind: "deposit_due"; amount: number; claimed?: boolean }
  | { kind: "refund_requested" }
  | { kind: "suspended" };

/** Validator matching {@link BidEligibility}. */
export const bidEligibilityValidator = v.union(
  v.object({ kind: v.literal("ok") }),
  v.object({
    kind: v.literal("incomplete"),
    step: v.union(v.literal(1), v.literal(2), v.literal(3)),
    totalSteps: v.union(v.literal(3), v.literal(4)),
  }),
  v.object({ kind: v.literal("under_review"), depositReceived: v.boolean() }),
  v.object({ kind: v.literal("needs_replacing"), count: v.number() }),
  v.object({
    kind: v.literal("deposit_due"),
    amount: v.number(),
    claimed: v.optional(v.boolean()),
  }),
  v.object({ kind: v.literal("refund_requested") }),
  v.object({ kind: v.literal("suspended") })
);

/**
 * Whether every personal and address detail needed for the chosen ID type is
 * present.
 *
 * @param profile - The profile slice
 * @returns True when nothing is missing
 */
export function hasAllDetails(profile: EligibilityProfile): boolean {
  if (
    profile.idType === undefined ||
    !profile.fullName ||
    !profile.phoneNumber ||
    !profile.streetAddress ||
    !profile.town ||
    !profile.postalCode
  ) {
    return false;
  }
  return profile.idType === "sa_id"
    ? Boolean(profile.idNumber)
    : Boolean(profile.passportNumber) && Boolean(profile.countryOfIssue);
}

/**
 * The `deposit_due` state for a deposit row: the row's own amount when there is
 * one, flagged when the buyer says they paid it.
 *
 * @param deposit - The user's deposit row, or null
 * @param amount - The amount due
 * @returns The state
 */
export function depositDue(
  deposit: Pick<Doc<"registrationDeposits">, "status"> | null,
  amount: number
): BidEligibility {
  return deposit?.status === "paid_claimed"
    ? { kind: "deposit_due", amount, claimed: true }
    : { kind: "deposit_due", amount };
}

/**
 * Works out a user's bid eligibility from plain data.
 *
 * Order of checks: verified and deposit satisfied is `ok`; verified with
 * a refund requested is `refund_requested`; verified without the deposit is
 * `deposit_due`; a rejected document is `needs_replacing`; a
 * submitted (or legacy pending) registration is `under_review`; otherwise the
 * first unfinished step is `incomplete`.
 *
 * @param input - Profile, documents, deposit row and the deposit setting
 * @param input.profile - The profile slice
 * @param input.documents - The user's registration documents
 * @param input.deposit - The user's deposit row, or null
 * @param input.depositSetting - Whether a deposit is required, and its amount
 * @param input.depositSetting.enabled - Whether a deposit is required
 * @param input.depositSetting.amount - The deposit amount in rand
 * @returns The eligibility
 */
export function computeBidEligibility(input: {
  profile: EligibilityProfile;
  documents: readonly EligibilityDocument[];
  deposit: Pick<Doc<"registrationDeposits">, "status" | "amount"> | null;
  depositSetting: { enabled: boolean; amount: number };
}): BidEligibility {
  const { profile, documents, deposit, depositSetting } = input;
  const depositReceived = deposit?.status === "received";

  if (profile.isVerified) {
    if (!depositSetting.enabled || depositReceived) return { kind: "ok" };
    // The buyer asked for the deposit back: bidding stays shut until they
    // cancel the request, and the copy says so instead of "pay a deposit".
    if (deposit?.status === "refund_requested") {
      return { kind: "refund_requested" };
    }
    return depositDue(deposit, deposit?.amount ?? depositSetting.amount);
  }

  const rejected = documents.filter((doc) => doc.status === "rejected").length;
  if (rejected > 0) return { kind: "needs_replacing", count: rejected };

  if (
    profile.registrationSubmittedAt !== undefined ||
    profile.kycStatus === "pending"
  ) {
    return { kind: "under_review", depositReceived };
  }

  const totalSteps = depositSetting.enabled ? 4 : 3;
  if (!hasAllDetails(profile))
    return { kind: "incomplete", step: 1, totalSteps };

  const kinds = new Set(documents.map((doc) => doc.kind));
  const hasId =
    profile.idType === "sa_id"
      ? kinds.has("id_front") && kinds.has("id_back")
      : kinds.has("passport_photo");
  if (!hasId) return { kind: "incomplete", step: 2, totalSteps };

  return { kind: "incomplete", step: 3, totalSteps };
}

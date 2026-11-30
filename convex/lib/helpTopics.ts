import { v } from "convex/values";

/** Customer contact topics, in form order. */
export const ticketTopics = [
  ["bidding", "Bidding"],
  ["payment", "Payment or deposit"],
  ["collection", "Collection"],
  ["selling", "Selling"],
  ["account", "Account or ID"],
  ["other", "Something else"],
] as const;

/** Validated customer contact topic. */
export const ticketTopicValidator = v.union(
  v.literal("bidding"),
  v.literal("payment"),
  v.literal("collection"),
  v.literal("selling"),
  v.literal("account"),
  v.literal("other")
);

/** Customer contact topic. */
export type TicketTopic = typeof ticketTopicValidator.type;

/** Labels for the public FAQ groups, in display order. */
export const faqTopics = [
  ["buying", "Buying"],
  ["payment", "Paying and collecting"],
  ["selling", "Selling"],
  ["account", "Account and ID"],
] as const;

/** Validated FAQ group. */
export const faqTopicValidator = v.union(
  v.literal("buying"),
  v.literal("payment"),
  v.literal("selling"),
  v.literal("account")
);

/** FAQ group recorded on an answer. */
export type FaqTopic = typeof faqTopicValidator.type;

/** Allowed private ticket photo formats. */
export const ticketPhotoTypeValidator = v.union(
  v.literal("image/jpeg"),
  v.literal("image/png"),
  v.literal("image/webp")
);

/** Maximum size of one ticket photo. */
export const MAX_TICKET_PHOTO_BYTES = 10 * 1024 * 1024;

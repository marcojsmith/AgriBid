import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { FaqTopic } from "./helpTopics";

/** Approved, initial Help answers. The buyer-fees example is calculated in the UI. */
export const helpFaqs: readonly {
  slug: string;
  topic: FaqTopic;
  question: string;
  answer: string;
}[] = [
  {
    slug: "buyer-fees",
    topic: "buying",
    question: "What will I pay if I win?",
    answer:
      "You pay the winning bid, the buyer’s premium and VAT on the premium.",
  },
  {
    slug: "closing",
    topic: "buying",
    question: "Why did the closing time change?",
    answer:
      "A bid in the last 2 minutes restarts that lot’s 2-minute countdown.",
  },
  {
    slug: "reserve",
    topic: "buying",
    question: "What if the reserve isn’t met?",
    answer:
      "The lot goes under consideration. The seller has 48 hours to accept the top bid. If they don’t accept, the lot stays unsold.",
  },
  {
    slug: "deposit",
    topic: "payment",
    question: "How does the deposit work?",
    answer:
      "When a deposit is required, pay it by EFT. It counts towards your first won lot. If you don’t buy, the refund goes back to the account you paid from.",
  },
  {
    slug: "pay-by",
    topic: "payment",
    question: "When do I have to pay?",
    answer:
      "Pay by EFT within 2 business days of winning. Check the exact pay-by date, bank details and your lot’s payment reference in My bids.",
  },
  {
    slug: "collection",
    topic: "payment",
    question: "When can I collect my lot?",
    answer:
      "Collect within 7 days of confirmed payment. Once payment is confirmed, My bids shows the collection address and the seller’s number so you can arrange collection.",
  },
  {
    slug: "sell-approval",
    topic: "selling",
    question: "When will my listing be reviewed?",
    answer:
      "You can save a draft before your ID is verified. Verify your ID before sending it for approval. The Sell form shows the current review time and photo requirements.",
  },
  {
    slug: "payout",
    topic: "selling",
    question: "When will I be paid?",
    answer:
      "Your payout is due 7 calendar days after the buyer’s payment is confirmed by default. Check My listings for the payout date.",
  },
  {
    slug: "id-check",
    topic: "account",
    question: "What do I need to register to bid?",
    answer:
      "A South African ID or passport, and proof of address up to 3 months old. You can bid once your documents are approved and any required deposit is received.",
  },
  {
    slug: "rejected",
    topic: "account",
    question: "What if a document is rejected?",
    answer:
      "Open Account to see what needs replacing. Upload only the document that was rejected.",
  },
  {
    slug: "how-to-bid",
    topic: "buying",
    question: "How do I bid?",
    answer:
      "Open a lot and choose your bid. Your documents must be approved, and any required deposit received, before you can bid. The first bid must be at least the opening price. After that, bid at least the current bid plus the lot’s minimum increase.\n\nA bid in the last 2 minutes restarts that lot’s 2-minute countdown. Every bid is binding.\n\nIf you win, pay by EFT within 2 business days. My bids shows what to pay and by when. If the reserve isn’t met, the seller decides whether to accept the top bid.",
  },
  {
    slug: "cancel-bid",
    topic: "buying",
    question: "Can I cancel a bid?",
    answer:
      "No. Every bid is binding, including a maximum bid. Check the amount before you confirm.",
  },
  {
    slug: "viewing",
    topic: "buying",
    question: "Can I see the machine before I bid?",
    answer:
      "Yes. Call us to book a viewing before you bid. Our number is at the top of Help.",
  },
];

/**
 * Assign one of the four topics to older rows and to edits made in the legacy editor.
 * @param question - The FAQ question text.
 * @returns The most relevant public topic.
 */
export function inferFaqTopic(question: string): FaqTopic {
  const approved = helpFaqs.find((item) => item.question === question);
  if (approved) return approved.topic;
  if (
    /\b(id|kyc|account|verif\w*|register\w*|registration|passport|document\w*)\b/i.test(
      question
    )
  )
    return "account";
  if (/\b(sell\w*|list\w*|payout\w*|commission)\b/i.test(question))
    return "selling";
  if (/\b(pay\w*|deposit|collect\w*|refund\w*|eft)\b/i.test(question))
    return "payment";
  return "buying";
}

/**
 * Derive a stable candidate while existing FAQ rows are being migrated.
 * @param question - The FAQ question text.
 * @returns A URL-safe slug candidate.
 */
export function faqSlugCandidate(question: string): string {
  const approved = helpFaqs.find((item) => item.question === question);
  if (approved) return approved.slug;
  const slug = question
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 70)
    .replace(/^-|-$/g, "");
  return slug || "answer";
}

/**
 * Link for a pre-Help FAQ row, preserved when its metadata is backfilled.
 * @param item - The legacy FAQ row.
 * @returns Its permanent fragment identifier.
 */
export function legacyFaqSlug(
  item: Pick<Doc<"faqItems">, "_id" | "question">
): string {
  return `${faqSlugCandidate(item.question)}--${item._id}`;
}

/**
 * Assign the slug once, using the item ID as a suffix for duplicate questions.
 * @param ctx - Mutation context.
 * @param item - The FAQ and its current metadata.
 * @param legacy - Whether to preserve the fragment already used for an older row.
 * @returns The row's permanent slug and topic.
 */
export async function ensureFaqMetadata(
  ctx: MutationCtx,
  item: Pick<Doc<"faqItems">, "slug" | "topic" | "question"> & {
    _id: Id<"faqItems">;
  },
  legacy = true
) {
  const base = faqSlugCandidate(item.question);
  const existing =
    item.slug === undefined && !legacy
      ? await ctx.db
          .query("faqItems")
          .withIndex("by_slug", (q) => q.eq("slug", base))
          .first()
      : null;
  return {
    slug: item.slug ?? (legacy || existing ? legacyFaqSlug(item) : base),
    topic: item.topic ?? inferFaqTopic(item.question),
  };
}

import type { MutationCtx } from "../_generated/server";
import { notify } from "./notify";
import { payByPushBody } from "./notificationSpecs";

/** Milliseconds in a day. */
const DAY_MS = 24 * 60 * 60 * 1000;
/** South Africa Standard Time is UTC+2 all year. */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/** A reminder goes out once the pay-by deadline is within this window. */
export const PAY_BY_REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Payments reminded per run; a full batch asks the cron wrapper to rerun. */
export const PAY_BY_REMINDER_BATCH = 100;

/**
 * Whether a pay-by deadline falls on today or tomorrow in SAST, judged by the
 * local calendar day of each, so the title always matches the date shown.
 *
 * @param payBy - The deadline (ms)
 * @param now - The current time (ms)
 * @returns "today" when both fall on the same SAST day, otherwise "tomorrow"
 */
export function dueLabelFor(payBy: number, now: number): "today" | "tomorrow" {
  const day = (ms: number) => Math.floor((ms + SAST_OFFSET_MS) / DAY_MS);
  return day(payBy) === day(now) ? "today" : "tomorrow";
}

/**
 * Sends the "payment due tomorrow" reminder, once per payment: every
 * `awaiting` payment whose pay-by deadline is still ahead but within 24 hours
 * and that has no `reminderSentAt`. Writes the in-app notification always and
 * the push unless the buyer switched "Lots you win" off, then stamps
 * `reminderSentAt` so the reminder never repeats.
 *
 * Payments already past their deadline are not reminded ("due tomorrow" would
 * be wrong), and a buyer who claimed to have paid is left alone.
 *
 * @param ctx - Mutation context
 * @param now - Current time (ms)
 * @returns How many reminders were sent and whether more may remain
 */
export async function sendPayByRemindersHandler(
  ctx: MutationCtx,
  now: number
): Promise<{ sent: number; hasMore: boolean }> {
  const due = await ctx.db
    .query("lotPayments")
    .withIndex("by_status_and_reminderSentAt_and_payBy", (q) =>
      q
        .eq("status", "awaiting")
        .eq("reminderSentAt", undefined)
        .gt("payBy", now)
        .lte("payBy", now + PAY_BY_REMINDER_WINDOW_MS)
    )
    .take(PAY_BY_REMINDER_BATCH);

  for (const payment of due) {
    const lot = await ctx.db.get("lots", payment.lotId);
    await ctx.db.patch("lotPayments", payment._id, {
      reminderSentAt: now,
      updatedAt: now,
    });
    // Nothing left to pay (the deposit covered it): only waiting for an admin
    // to confirm, so there is nothing to remind the buyer about.
    if (payment.amountDue <= 0) continue;
    const snapshot = {
      lotTitle: lot?.title,
      lotNumber: lot?.lotNumber,
      amount: payment.amountDue,
      payBy: payment.payBy,
      dueLabel: dueLabelFor(payment.payBy, now),
    };
    await notify(ctx, {
      recipientId: payment.buyerId,
      kind: "payByReminder",
      target: { type: "payment", paymentId: payment._id, lotId: payment.lotId },
      snapshot,
      eventKey: `payment:${payment._id}`,
      onExisting: "refreshIfChanged",
      pushTag: `payby-${payment.lotId}`,
      pushBody: payByPushBody(snapshot),
    });
  }
  return {
    sent: due.length,
    hasMore: due.length >= PAY_BY_REMINDER_BATCH,
  };
}

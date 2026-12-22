import type { MutationCtx } from "../_generated/server";
import { notify } from "./notify";
import { payByPushBody } from "./notificationSpecs";
import { isEarlyMorning } from "./pushLimits";

/** Milliseconds in a day. */
const DAY_MS = 24 * 60 * 60 * 1000;
/** South Africa Standard Time is UTC+2 all year. */
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/** A reminder goes out once the pay-by deadline is within this window. */
export const PAY_BY_REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Payments reminded per run; a full batch asks the cron wrapper to rerun. */
export const PAY_BY_REMINDER_BATCH = 100;

/** Names the weekday of a SAST calendar day (UTC midnight of that date). */
const weekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  timeZone: "UTC",
});

/**
 * Whether a deadline is the last millisecond of a South African day, as an
 * admin's extended pay-by date is.
 *
 * @param payBy - The deadline (ms)
 * @returns True at 23:59:59.999 SAST
 */
function isEndOfSastDay(payBy: number): boolean {
  return (payBy + 1 + SAST_OFFSET_MS) % DAY_MS === 0;
}

/**
 * The due label for a pay-by deadline, judged by the SAST calendar day of
 * each, so the title always matches the date shown: "today", "tomorrow", or
 * the weekday name of the deadline's day for anything later (N-10).
 *
 * @param payBy - The deadline (ms)
 * @param now - The current time (ms)
 * @returns "today", "tomorrow" or a weekday name such as "Monday"
 */
export function dueLabelFor(payBy: number, now: number): string {
  const day = (ms: number) => Math.floor((ms + SAST_OFFSET_MS) / DAY_MS);
  const daysAway = day(payBy) - day(now);
  if (daysAway === 0) return "today";
  if (daysAway === 1) return "tomorrow";
  return weekdayFormatter.format(new Date(day(payBy) * DAY_MS));
}

/**
 * Sends the pay-by reminder, once per deadline (an admin's extension clears
 * `reminderSentAt`, so the new date is reminded too): every
 * `awaiting` payment whose pay-by deadline is still ahead but within 24 hours
 * and that has no `reminderSentAt`. Writes the in-app notification always and
 * the push unless the buyer switched "Lots you win" off, then stamps
 * `reminderSentAt` so the reminder never repeats for that deadline.
 *
 * A deadline at the end of a day (an admin's extension) enters the window at
 * midnight, so its reminder is held until 06:00 on the due day.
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

  const early = isEarlyMorning(now);
  let sent = 0;
  for (const payment of due) {
    if (early && isEndOfSastDay(payment.payBy)) continue;
    sent += 1;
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
    sent,
    // Held rows stay in the window, so only a fully processed batch asks for
    // another run.
    hasMore: sent >= PAY_BY_REMINDER_BATCH,
  };
}

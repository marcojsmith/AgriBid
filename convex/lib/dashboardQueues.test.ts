import { describe, expect, it, vi } from "vitest";

import {
  QUEUE_LIMIT,
  readQueueSafely,
  sortQueues,
  summariseQueue,
  type QueueKey,
  type QueueSummary,
} from "./dashboardQueues";

const sast = (
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): number => Date.UTC(year, month - 1, day, hour - 2, minute, second, ms);

const NOW = sast(2026, 12, 2, 12);

const queue = (overrides: Partial<QueueSummary>): QueueSummary => ({
  key: "supportTickets",
  count: 1,
  capped: false,
  oldestAt: null,
  oldestDueAt: null,
  overdueCount: 0,
  dueTodayCount: 0,
  ...overrides,
});

describe("summariseQueue", () => {
  it("returns a known zero for no rows", () => {
    expect(summariseQueue("supportTickets", [], NOW, "day")).toEqual({
      key: "supportTickets",
      count: 0,
      capped: false,
      oldestAt: null,
      oldestDueAt: null,
      overdueCount: 0,
      dueTodayCount: 0,
    });
  });

  it("takes the oldest timestamp whatever the row order", () => {
    const row = summariseQueue(
      "lotReports",
      [{ at: 300 }, { at: 100 }, { at: 200 }, {}],
      NOW,
      "day"
    );
    expect(row.count).toBe(4);
    expect(row.oldestAt).toBe(100);
  });

  it("caps at the read limit and says so", () => {
    const items = Array.from({ length: QUEUE_LIMIT + 1 }, (_, i) => ({
      at: i,
    }));
    const row = summariseQueue("supportTickets", items, NOW, "day");
    expect(row.count).toBe(QUEUE_LIMIT);
    expect(row.capped).toBe(true);
    const exact = summariseQueue("supportTickets", items.slice(1), NOW, "day");
    expect(exact.count).toBe(QUEUE_LIMIT);
    expect(exact.capped).toBe(false);
  });

  it("counts a day-rule deadline as due on its SAST day and overdue the day after", () => {
    const dueToday = sast(2026, 12, 2, 23, 59, 59, 999);
    const dueEarlierToday = sast(2026, 12, 2, 0, 0);
    const yesterdayLate = sast(2026, 12, 1, 23, 59, 59, 999);
    const tomorrow = sast(2026, 12, 3);
    const row = summariseQueue(
      "sellerPayouts",
      [
        { dueAt: dueToday },
        { dueAt: dueEarlierToday },
        { dueAt: yesterdayLate },
        { dueAt: tomorrow },
        {},
      ],
      NOW,
      "day"
    );
    expect(row.overdueCount).toBe(1);
    expect(row.dueTodayCount).toBe(2);
    expect(row.oldestDueAt).toBe(yesterdayLate);
  });

  it("counts an instant-rule deadline as overdue the moment it passes", () => {
    const row = summariseQueue(
      "draftSales",
      [
        { dueAt: NOW - 1 },
        { dueAt: NOW },
        { dueAt: NOW + 60_000 },
        { dueAt: sast(2026, 12, 3, 9) },
      ],
      NOW,
      "instant"
    );
    expect(row.overdueCount).toBe(1);
    // Due at this very instant and later today both count as due today.
    expect(row.dueTodayCount).toBe(2);
  });

  it("reports capped when the rows behind the items were cut off", () => {
    const row = summariseQueue("buyerDocuments", [{ at: 1 }], NOW, "day", {
      capped: true,
    });
    expect(row.count).toBe(1);
    expect(row.capped).toBe(true);
  });

  it("keeps extra fields", () => {
    const row = summariseQueue("lotReview", [{}], NOW, "day", {
      legacyUntimed: 1,
    });
    expect(row.legacyUntimed).toBe(1);
  });
});

describe("sortQueues", () => {
  it("puts overdue first, in oldest-deadline order, then due today, then waiting", () => {
    const sorted = sortQueues([
      queue({ key: "supportTickets", oldestAt: 5 }),
      queue({ key: "sellerPayouts", dueTodayCount: 1, oldestDueAt: 10 }),
      queue({ key: "lotReview", overdueCount: 2, oldestDueAt: 300 }),
      queue({ key: "latePayments", overdueCount: 1, oldestDueAt: 200 }),
    ]);
    expect(sorted.map((q) => q.key)).toEqual([
      "latePayments",
      "lotReview",
      "sellerPayouts",
      "supportTickets",
    ]);
  });

  it("orders the waiting queues by the agreed priority", () => {
    const keys = [
      "sellerBios",
      "supportTickets",
      "buyerDocuments",
      "depositClaims",
      "depositRefunds",
      "buyerPayments",
      "lotReports",
    ] as const;
    const sorted = sortQueues(keys.map((key) => queue({ key })));
    expect(sorted.map((q) => q.key)).toEqual([
      "lotReports",
      "buyerPayments",
      "depositRefunds",
      "depositClaims",
      "buyerDocuments",
      "supportTickets",
      "sellerBios",
    ]);
  });

  it("puts known zeros last", () => {
    const sorted = sortQueues([
      queue({ key: "lotReports", count: 0 }),
      queue({ key: "sellerBios", count: 1 }),
    ]);
    expect(sorted.map((q) => q.key)).toEqual(["sellerBios", "lotReports"]);
  });

  it("does not change its input", () => {
    const input = [queue({ key: "sellerBios" }), queue({ key: "lotReports" })];
    sortQueues(input);
    expect(input.map((q) => q.key)).toEqual(["sellerBios", "lotReports"]);
  });
});

describe("readQueueSafely", () => {
  it("returns the summary on success", async () => {
    const row = queue({ key: "lotReports" });
    expect(
      await readQueueSafely("lotReports", () => Promise.resolve(row))
    ).toBe(row);
  });

  it("returns null, never a zero, when the read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await readQueueSafely("lotReports", () =>
      Promise.reject(new Error("read limit"))
    );
    expect(result).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("sortQueues: blocked drafts", () => {
  const row = (
    key: QueueKey,
    overrides: Partial<QueueSummary> = {}
  ): QueueSummary => ({
    key,
    count: 1,
    capped: false,
    oldestAt: null,
    oldestDueAt: null,
    overdueCount: 0,
    dueTodayCount: 0,
    ...overrides,
  });

  it("ranks a row with blocked drafts as due today, below overdue work", () => {
    const sorted = sortQueues([
      row("lotReports"),
      row("draftSales", { count: 0, blocked: 1 }),
      row("lotReview", { overdueCount: 1 }),
    ]);
    expect(sorted.map(({ key }) => key)).toEqual([
      "lotReview",
      "draftSales",
      "lotReports",
    ]);
  });
});

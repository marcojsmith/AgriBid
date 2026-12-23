import { describe, expect, it } from "vitest";

import {
  CONFIRMATION_BUSINESS_DAYS,
  DEPOSIT_CONFIRMATION_WAIT_TEXT,
  PAYMENT_CONFIRMATION_WAIT_TEXT,
} from "../../convex/constants";
import {
  MY_BIDS_TABS,
  bidRowBadge,
  sortLiveRows,
  defaultTab,
  formatShortDay,
  lotMeta,
  panelId,
  paymentBanner,
  parseTab,
  registrationBanner,
  rowClosesAt,
  spokenRemaining,
  tabCount,
  tabId,
  tabLabel,
  watchedCardState,
} from "./myBids";

/**
 * `formatRand` uses no-break spaces; tests compare with plain ones.
 *
 * @param text - Text from the UI
 * @returns The text with plain spaces
 */
const plain = (text: string | undefined) => text?.replaceAll(" ", " ");

const NOW = Date.UTC(2026, 10, 25, 6, 30); // Wed 25 Nov 2026, 08:30 SAST
const HOUR = 3_600_000;

describe("parseTab", () => {
  it("accepts the four tabs", () => {
    expect(parseTab("bidding")).toBe("bidding");
    expect(parseTab("won")).toBe("won");
    expect(parseTab("lost")).toBe("lost");
    expect(parseTab("watching")).toBe("watching");
  });

  it("returns null for anything else", () => {
    expect(parseTab(null)).toBeNull();
    expect(parseTab("")).toBeNull();
    expect(parseTab("Won")).toBeNull();
    expect(parseTab("settings")).toBeNull();
  });
});

describe("defaultTab", () => {
  it("opens Bidding when there are lots to bid on", () => {
    expect(defaultTab({ biddingCount: 2, awaitingPayment: true })).toBe(
      "bidding"
    );
  });

  it("opens Won when Bidding is empty and a lot awaits payment", () => {
    expect(defaultTab({ biddingCount: 0, awaitingPayment: true })).toBe("won");
  });

  it("stays on Bidding when nothing awaits payment", () => {
    expect(defaultTab({ biddingCount: 0, awaitingPayment: false })).toBe(
      "bidding"
    );
  });
});

describe("bidRowBadge", () => {
  const base = {
    status: "assigned",
    isWinning: false,
    isLeadingConsideration: false,
  };

  it("shows Outbid when the buyer does not lead", () => {
    expect(bidRowBadge(base)).toBe("outbid");
  });

  it("shows Leading when the buyer leads", () => {
    expect(bidRowBadge({ ...base, isWinning: true })).toBe("leading");
  });

  it("says where the buyer stands while the close is extended", () => {
    const extended = { isExtended: true, extendedEndTime: NOW + 60_000 };
    expect(bidRowBadge({ ...base, ...extended })).toBe("outbid");
    expect(bidRowBadge({ ...base, ...extended, isWinning: true })).toBe(
      "leading"
    );
  });

  it("shows the consideration pill for a lot with the seller", () => {
    expect(bidRowBadge({ ...base, status: "under_consideration" })).toBe(
      "consideration"
    );
  });
});

describe("registrationBanner", () => {
  it("is null when the buyer can bid", () => {
    expect(registrationBanner({ kind: "ok" })).toBeNull();
  });

  it("asks an unfinished buyer to continue", () => {
    expect(
      registrationBanner({ kind: "incomplete", step: 2, totalSteps: 4 })
    ).toEqual({
      kind: "warn",
      text: "Finish registration to bid. Step 2 of 4.",
      label: "Continue registration",
      to: "/register",
      variant: "default",
    });
  });

  it("says documents are under review", () => {
    expect(
      registrationBanner({ kind: "under_review", depositReceived: false })
    ).toMatchObject({
      kind: "info",
      text: "Documents under review. We check them within 2 business days.",
      to: "/register/status",
      variant: "outline",
    });
  });

  it("counts documents that need replacing", () => {
    expect(
      registrationBanner({ kind: "needs_replacing", count: 1 })?.text
    ).toBe("One document needs replacing.");
    expect(
      registrationBanner({ kind: "needs_replacing", count: 2 })?.text
    ).toBe("2 documents need replacing.");
  });

  it("names the deposit amount", () => {
    expect(
      registrationBanner({ kind: "deposit_due", amount: 5000 })
    ).toMatchObject({ kind: "warn", label: "Pay deposit" });
    expect(
      plain(registrationBanner({ kind: "deposit_due", amount: 5000 })?.text)
    ).toBe("Pay your R 5 000 deposit to bid.");
  });

  it("does not ask for a claimed deposit again", () => {
    expect(
      registrationBanner({ kind: "deposit_due", amount: 5000, claimed: true })
    ).toEqual({
      kind: "info",
      text: "We're checking your deposit payment. We confirm deposits within 1 business day and notify you.",
      label: "See my registration",
      to: "/register/status",
      variant: "outline",
    });
  });

  it("handles a requested refund", () => {
    expect(registrationBanner({ kind: "refund_requested" })).toMatchObject({
      kind: "info",
      label: "Manage deposit",
    });
  });
});

describe("paymentBanner", () => {
  const awaiting = {
    status: "awaiting" as const,
    amountDue: 113_496,
    payBy: Date.UTC(2026, 10, 26, 9, 0),
  };

  it("asks for the one unpaid lot", () => {
    const banner = paymentBanner([awaiting], NOW);
    expect(banner?.kind).toBe("warn");
    expect(plain(banner?.text)).toBe("Pay R 113 496 by Thu 26 Nov");
  });

  it("counts several unpaid lots and names the first deadline", () => {
    const later = { ...awaiting, payBy: awaiting.payBy + 24 * HOUR };
    expect(paymentBanner([later, awaiting], NOW)).toEqual({
      kind: "warn",
      text: "2 lots to pay. First due Thu 26 Nov",
    });
  });

  it("says a claimed payment is being checked", () => {
    expect(
      paymentBanner([{ ...awaiting, status: "paid_claimed" }], NOW)
    ).toEqual({ kind: "info", text: PAYMENT_CONFIRMATION_WAIT_TEXT });
  });

  it("gives the collection date of a confirmed payment", () => {
    expect(
      paymentBanner(
        [
          {
            ...awaiting,
            status: "confirmed",
            collectBy: Date.UTC(2026, 11, 1, 9, 0),
          },
        ],
        NOW
      )
    ).toEqual({
      kind: "ok",
      text: "Payment received. Collect by Tue 1 Dec.",
    });
  });

  it("says nothing once the collection date has passed or there are no rows", () => {
    expect(paymentBanner([], NOW)).toBeNull();
    expect(
      paymentBanner(
        [{ ...awaiting, status: "confirmed", collectBy: NOW - HOUR }],
        NOW
      )
    ).toBeNull();
    expect(
      paymentBanner([{ ...awaiting, status: "confirmed" }], NOW)
    ).toBeNull();
  });
});

describe("paymentBanner when late", () => {
  const DAY = 24 * HOUR;
  const late = {
    status: "awaiting" as const,
    amountDue: 1000,
    payBy: Date.UTC(2026, 10, 20, 9, 0),
  };
  const ahead = { ...late, amountDue: 500, payBy: NOW + 2 * DAY };

  it("says one payment is overdue, how much and when it was due", () => {
    expect(plain(paymentBanner([late], NOW)?.text)).toBe(
      "Payment overdue. Pay R 1 000 now, or contact us if you need more time. It was due Fri 20 Nov."
    );
  });

  it("adds up several overdue payments", () => {
    const later = { ...late, amountDue: 250, payBy: late.payBy + DAY };
    expect(plain(paymentBanner([later, late], NOW)?.text)).toBe(
      "2 payments overdue, R 1 250 in total. Pay each lot separately, using its own reference. The first was due Fri 20 Nov."
    );
  });

  it("keeps several overdue and one still ahead apart", () => {
    expect(plain(paymentBanner([ahead, late, late], NOW)?.text)).toMatch(
      /^2 payments overdue, R 2 000 in total\. Pay each lot separately, using its own reference\. The first was due Fri 20 Nov\. 1 more lot to pay, next by /
    );
  });

  it("can leave out 'contact us' where there is no link for it", () => {
    expect(
      plain(
        paymentBanner([late], NOW, undefined, { offerContact: false })?.text
      )
    ).toBe("Payment overdue. Pay R 1 000 now. It was due Fri 20 Nov.");
  });

  it("keeps the overdue amount apart from what is not yet due", () => {
    const text = plain(paymentBanner([ahead, late], NOW)?.text);
    expect(text).toContain("Payment overdue. Pay R 1 000 now");
    expect(text).toContain("1 more lot to pay, next by ");
    expect(plain(paymentBanner([ahead, ahead, late], NOW)?.text)).toContain(
      "2 more lots to pay"
    );
  });

  it("counts from the summary, not only the loaded rows", () => {
    const banner = paymentBanner([], NOW, {
      awaitingCount: 2,
      claimedCount: 0,
      awaiting: [late, late],
    });
    expect(plain(banner?.text)).toContain(
      "2 payments overdue, R 2 000 in total. Pay each lot separately"
    );
  });

  it("is not late on the pay-by day, and never for a claimed payment", () => {
    expect(
      plain(paymentBanner([{ ...late, payBy: NOW - HOUR }], NOW)?.text)
    ).toMatch(/^Pay R 1 000 by /);
    expect(
      paymentBanner([{ ...late, status: "paid_claimed" }], NOW)?.text
    ).toBe(PAYMENT_CONFIRMATION_WAIT_TEXT);
  });
});

describe("formatShortDay", () => {
  it("formats in South African time without a time of day", () => {
    expect(formatShortDay(Date.UTC(2026, 10, 24, 22, 30))).toBe("Wed 25 Nov");
  });
});

describe("spokenRemaining", () => {
  it("says the two largest units in words", () => {
    expect(spokenRemaining(2 * HOUR + 30 * 60_000)).toBe("2 hours 30 minutes");
    expect(spokenRemaining(112_000)).toBe("1 minute 52 seconds");
    expect(spokenRemaining(3 * 24 * HOUR + HOUR)).toBe("3 days 1 hour");
    expect(spokenRemaining(500)).toBe("0 seconds");
  });
});

describe("tab helpers", () => {
  const counts = { bidding: 5, won: 1, lost: 2, watching: 4 };

  it("names tabs, panels, labels and counts", () => {
    expect(tabId("won")).toBe("my-bids-tab-won");
    expect(panelId("won")).toBe("my-bids-panel-won");
    expect(MY_BIDS_TABS.map((tab) => tabLabel(tab))).toEqual([
      "Bidding",
      "Won",
      "Lost",
      "Watching",
    ]);
    expect(MY_BIDS_TABS.map((tab) => tabCount(counts, tab))).toEqual([
      5, 1, 2, 4,
    ]);
  });
});

describe("rowClosesAt", () => {
  it("prefers the soft-close extension", () => {
    expect(rowClosesAt({ extendedEndTime: 2, auctionEndTime: 1 })).toBe(2);
    expect(rowClosesAt({ auctionEndTime: 1 })).toBe(1);
    expect(rowClosesAt({})).toBeUndefined();
  });
});

describe("lotMeta", () => {
  it("joins what is known and drops zeros and blanks", () => {
    expect(
      lotMeta({
        _id: "a",
        title: "T",
        year: 2016,
        operatingHours: 4850,
        location: "Malmesbury",
      })
    ).toBe("2016 · 4 850 hrs · Malmesbury");
    expect(
      lotMeta({
        _id: "a",
        title: "T",
        year: 0,
        operatingHours: 0,
        location: " ",
      })
    ).toBe("");
  });
});

describe("watchedCardState", () => {
  const base = { currentPrice: 100, startingPrice: 100 };

  it("maps closed lots to their outcome", () => {
    expect(watchedCardState({ ...base, status: "sold" }).state).toBe("sold");
    expect(watchedCardState({ ...base, status: "unsold" }).state).toBe(
      "not-sold"
    );
    expect(
      watchedCardState({ ...base, status: "under_consideration" }).state
    ).toBe("under-consideration");
  });

  it("tells an opening price from a current bid", () => {
    expect(watchedCardState({ ...base, status: "assigned" })).toEqual({
      state: "open",
      price: 100,
    });
    expect(
      watchedCardState({ ...base, currentPrice: 150, status: "assigned" })
    ).toEqual({ state: "current-bid", price: 150 });
  });
});

describe("sortLiveRows", () => {
  const row = (id: string, isWinning: boolean, closesIn: number) => ({
    id,
    isWinning,
    auctionEndTime: NOW + closesIn,
  });

  it("puts outbid lots first, then the lots closing soonest", () => {
    const sorted = sortLiveRows(
      [
        row("leading-soon", true, 1_000),
        row("outbid-late", false, 9_000),
        row("leading-late", true, 8_000),
        row("outbid-soon", false, 5_000),
      ],
      NOW
    );
    expect(sorted.map((r) => r.id)).toEqual([
      "outbid-soon",
      "outbid-late",
      "leading-soon",
      "leading-late",
    ]);
  });

  it("uses the extended close, and puts lots already closed last", () => {
    const sorted = sortLiveRows(
      [
        row("closed-outbid", false, -1_000),
        { ...row("extended", false, -5_000), extendedEndTime: NOW + 60_000 },
        row("leading", true, 1_000),
        row("outbid", false, 30_000),
      ],
      NOW
    );
    expect(sorted.map((r) => r.id)).toEqual([
      "outbid",
      "extended",
      "leading",
      "closed-outbid",
    ]);
  });
});

describe("confirmation wait copy", () => {
  it("promises payments and deposits from one number of business days", () => {
    expect(CONFIRMATION_BUSINESS_DAYS).toBe(1);
    expect(PAYMENT_CONFIRMATION_WAIT_TEXT).toBe(
      "We confirm payments within 1 business day and notify you."
    );
    expect(DEPOSIT_CONFIRMATION_WAIT_TEXT).toBe(
      "We confirm deposits within 1 business day and notify you."
    );
  });
});

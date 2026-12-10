import { describe, expect, it, vi } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";
import {
  actionAccessibleName,
  actNowRank,
  emphasisFor,
  emphasizedRowId,
  formatRowTime,
  groupInboxRows,
  readLastVisit,
  rowFactLine,
  rowHref,
  rowObjectLabel,
  rowTitle,
  safeLocalStorage,
  sastDayStart,
  sinceLabel,
  uniqueRowsById,
  writeLastVisit,
  type InboxRow,
} from "./notificationView";

const HOUR = 60 * 60 * 1000;

/** Thu 26 Nov 2026 00:00:00 SAST, as epoch ms. */
const THU_START = Date.UTC(2026, 10, 25, 22);
/** Wed 25 Nov 2026 23:59:59.999 SAST. */
const WED_LAST_MS = THU_START - 1;
/** Thu 26 Nov 2026 12:00 SAST: the fixed clock for every `now`. */
const NOW = THU_START + 12 * HOUR;

let nextId = 0;

/**
 * A row with every field set to a plain default.
 *
 * @param overrides - Fields to replace
 * @returns The row
 */
function makeRow(overrides: Partial<InboxRow> = {}): InboxRow {
  nextId += 1;
  return {
    _id: `row-${String(nextId)}`,
    _creationTime: NOW / 1000,
    recipientId: "user-1",
    type: "warning",
    title: "You were outbid",
    message: "Your bid was R 100",
    link: "/lots/1",
    isRead: false,
    createdAt: NOW,
    resolution: "current",
    ...overrides,
  } as unknown as InboxRow;
}

describe("sastDayStart", () => {
  it("returns SAST midnight for the SAST day containing the time", () => {
    expect(sastDayStart(THU_START)).toBe(THU_START);
    expect(sastDayStart(THU_START + 13 * HOUR)).toBe(THU_START);
  });

  it("puts the last millisecond of Wednesday on Wednesday", () => {
    expect(sastDayStart(WED_LAST_MS)).toBe(THU_START - 24 * HOUR);
  });
});

describe("groupInboxRows", () => {
  it("splits rows by SAST day and keeps server order in each group", () => {
    const todayLate = makeRow({ createdAt: NOW - HOUR });
    const todayEarly = makeRow({ createdAt: NOW - 3 * HOUR });
    const earlier = makeRow({ createdAt: WED_LAST_MS });
    const { today, earlier: earlierGroup } = groupInboxRows(
      [todayLate, todayEarly, earlier],
      NOW
    );
    expect(today).toEqual([todayLate, todayEarly]);
    expect(earlierGroup).toEqual([earlier]);
  });

  it("moves pinned rows to the front of today, keeping their order", () => {
    const plain = makeRow({ createdAt: NOW });
    const pinnedA = makeRow({ pinnedUntilPaid: true, createdAt: NOW - HOUR });
    const pinnedB = makeRow({
      pinnedUntilPaid: true,
      createdAt: NOW - 2 * HOUR,
    });
    const { today } = groupInboxRows([plain, pinnedA, pinnedB], NOW);
    expect(today).toEqual([pinnedA, pinnedB, plain]);
  });

  it("moves a pinned row from an earlier day into today, whatever its createdAt", () => {
    const plain = makeRow({ createdAt: NOW });
    const earlierPlain = makeRow({ createdAt: WED_LAST_MS });
    const pinnedYesterday = makeRow({
      pinnedUntilPaid: true,
      createdAt: WED_LAST_MS - 1000,
    });
    const { today, earlier } = groupInboxRows(
      [plain, earlierPlain, pinnedYesterday],
      NOW
    );
    expect(today).toEqual([pinnedYesterday, plain]);
    expect(earlier).toEqual([earlierPlain]);
  });

  it("never moves a row by read state", () => {
    const readNewest = makeRow({ isRead: true, createdAt: NOW });
    const unreadOlder = makeRow({ isRead: false, createdAt: NOW - HOUR });
    const { today } = groupInboxRows([readNewest, unreadOlder], NOW);
    expect(today).toEqual([readNewest, unreadOlder]);
  });
});

describe("uniqueRowsById", () => {
  it("keeps the first row for each _id, in order", () => {
    const aId = "a" as Id<"notifications">;
    const bId = "b" as Id<"notifications">;
    const a = makeRow({ _id: aId });
    const b = makeRow({ _id: bId });
    const aAgain = makeRow({ _id: aId, title: "Repeated by the next page" });
    expect(uniqueRowsById([a, b, aAgain])).toEqual([a, b]);
  });

  it("returns an empty list unchanged", () => {
    expect(uniqueRowsById([])).toEqual([]);
  });
});

describe("actNowRank", () => {
  it("ranks pay now first, then the kinds, then the review labels", () => {
    expect(
      actNowRank(makeRow({ action: { label: "Pay now", href: "/my-bids" } }))
    ).toBe(0);
    expect(actNowRank(makeRow({ kind: "outbid" }))).toBe(1);
    expect(actNowRank(makeRow({ kind: "reserveDecisionNeeded" }))).toBe(2);
    expect(actNowRank(makeRow({ kind: "lotReturned" }))).toBe(3);
    for (const label of [
      "Review lot",
      "Check payment",
      "Review refund",
      "Review bio",
    ]) {
      expect(
        actNowRank(makeRow({ action: { label, href: "/x" } })),
        label
      ).toBe(4);
    }
  });

  it("is null for view-only, removed, withdrawn and actionless rows", () => {
    expect(actNowRank(makeRow())).toBeNull();
    expect(
      actNowRank(
        makeRow({ action: { label: "View listing", href: "/lots/1" } })
      )
    ).toBeNull();
    expect(
      actNowRank(
        makeRow({
          resolution: "removed",
          action: { label: "Browse auctions", href: "/auctions" },
        })
      )
    ).toBeNull();
    expect(
      actNowRank(
        makeRow({
          resolution: "withdrawn",
          action: { label: "Review lot", href: "/x" },
        })
      )
    ).toBeNull();
  });
});

describe("emphasizedRowId", () => {
  it("picks the row with the lowest rank, first in list order on a tie", () => {
    const review = makeRow({ action: { label: "Review lot", href: "/x" } });
    const outbid = makeRow({ kind: "outbid" });
    const outbidLater = makeRow({ kind: "outbid" });
    const pay = makeRow({ action: { label: "Pay now", href: "/x" } });
    const rows = [review, outbid, outbidLater, pay];
    expect(emphasizedRowId(rows)).toBe(pay._id);
    expect(emphasizedRowId([review, outbid, outbidLater])).toBe(outbid._id);
  });

  it("is null when no row needs action", () => {
    expect(emphasizedRowId([makeRow(), makeRow()])).toBeNull();
    expect(emphasizedRowId([])).toBeNull();
  });
});

describe("emphasisFor", () => {
  it("fills the emphasised row, outlines other act-now rows, links view-only rows", () => {
    const pay = makeRow({ action: { label: "Pay now", href: "/x" } });
    const outbid = makeRow({
      kind: "outbid",
      action: { label: "Bid again", href: "/y" },
    });
    const view = makeRow({ action: { label: "View lot", href: "/z" } });
    expect(emphasisFor(pay, pay._id)).toBe("filled");
    expect(emphasisFor(outbid, pay._id)).toBe("outline");
    expect(emphasisFor(view, pay._id)).toBe("link");
  });

  it("draws no button for a row without an action", () => {
    expect(emphasisFor(makeRow(), null)).toBe("none");
  });

  it("draws no button for a withdrawn row, whatever its action says", () => {
    const withdrawn = makeRow({
      resolution: "withdrawn",
      action: { label: "Pay now", href: "/x" },
    });
    expect(emphasisFor(withdrawn, null)).toBe("none");
  });
});

describe("safeLocalStorage", () => {
  it("returns the browser's local storage", () => {
    expect(safeLocalStorage()).toBe(window.localStorage);
  });

  it("returns null when reading the storage throws", () => {
    const spy = vi
      .spyOn(window, "localStorage", "get")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    expect(safeLocalStorage()).toBeNull();
    spy.mockRestore();
  });
});

describe("rowHref, rowTitle, rowObjectLabel and rowFactLine", () => {
  const withdrawn = makeRow({
    resolution: "withdrawn",
    title: "Reserve met on John Deere 8370RT",
    message: "The reserve on John Deere 8370RT was met",
    link: "/lots/secret",
    action: { label: "View lot", href: "/lots/secret" },
  });

  it("gives a withdrawn row no href", () => {
    expect(rowHref(withdrawn)).toBeUndefined();
  });

  it("prefers the action href and falls back to the link", () => {
    expect(
      rowHref(makeRow({ action: { label: "Pay now", href: "/my-bids" } }))
    ).toBe("/my-bids");
    expect(rowHref(makeRow())).toBe("/lots/1");
    expect(rowHref(makeRow({ link: undefined }))).toBeUndefined();
  });

  it("shows a withdrawn row only its generic wording", () => {
    expect(rowTitle(withdrawn)).toBe("Notice unavailable");
    expect(rowFactLine(withdrawn)).toBe("This notice is no longer available.");
    expect(rowObjectLabel(withdrawn)).toBeUndefined();
  });

  it("shows a removed row as 'Lot no longer available', keeping its stored title and snapshot", () => {
    const removed = makeRow({
      resolution: "removed",
      title: "Reserve met",
      message: "Reserve met on John Deere 8370RT. Top bid R 100 000.",
      card: { title: "John Deere 8370RT" },
    });
    expect(rowTitle(removed)).toBe("Reserve met");
    expect(rowObjectLabel(removed)).toBe("John Deere 8370RT");
    expect(rowFactLine(removed)).toBe("Lot no longer available");
  });

  it("uses the stored title and message for a current row", () => {
    const row = makeRow({ card: { title: "JCB 3CX 4×4 TLB" } });
    expect(rowTitle(row)).toBe("You were outbid");
    expect(rowObjectLabel(row)).toBe("JCB 3CX 4×4 TLB");
    expect(rowFactLine(row)).toBe("Your bid was R 100");
    expect(rowObjectLabel(makeRow())).toBeUndefined();
  });
});

describe("actionAccessibleName", () => {
  it("adds the card title after the label", () => {
    expect(
      actionAccessibleName(
        makeRow({
          action: { label: "View listing", href: "/lots/1" },
          card: { title: "John Deere 8370RT" },
        })
      )
    ).toBe("View listing: John Deere 8370RT");
  });

  it("uses the label alone without a card title", () => {
    expect(
      actionAccessibleName(
        makeRow({ action: { label: "Bid again", href: "/auctions" } })
      )
    ).toBe("Bid again");
  });
});

describe("formatRowTime", () => {
  it("shows the time on the same SAST day", () => {
    expect(formatRowTime(NOW - 2 * HOUR, NOW)).toBe("10:00");
  });

  it("shows weekday, day and short month on an earlier day", () => {
    expect(formatRowTime(Date.UTC(2026, 10, 24, 9, 7), NOW)).toBe("Tue 24 Nov");
  });
});

describe("last visit", () => {
  it("round-trips through storage", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };
    expect(readLastVisit(storage)).toBeNull();
    writeLastVisit(storage, NOW);
    expect(map.get("agribid.inbox.lastVisit")).toBe(String(NOW));
    expect(readLastVisit(storage)).toBe(NOW);
  });

  it("returns null for a value that is not a number", () => {
    const storage = {
      getItem: () => "soon",
      setItem: () => {
        return undefined;
      },
    };
    expect(readLastVisit(storage)).toBeNull();
  });

  it("treats an empty stored value as unset, not as the epoch", () => {
    const storage = {
      getItem: () => "",
      setItem: () => {
        return undefined;
      },
    };
    expect(readLastVisit(storage)).toBeNull();
  });

  it("swallows a throwing storage", () => {
    const read = vi.fn(() => {
      throw new Error("blocked");
    });
    expect(readLastVisit({ getItem: read, setItem: read })).toBeNull();
    const set = vi.fn(() => {
      throw new Error("blocked");
    });
    expect(() => {
      writeLastVisit({ getItem: set, setItem: set }, NOW);
    }).not.toThrow();
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("shows the since label only after six hours", () => {
    const tuesday = Date.UTC(2026, 10, 24, 9, 7);
    expect(sinceLabel(NOW - 6 * HOUR, NOW)).toBe("since Thu 26 Nov");
    expect(sinceLabel(tuesday, NOW)).toBe("since Tue 24 Nov");
    expect(sinceLabel(NOW - 6 * HOUR + 1, NOW)).toBeNull();
    expect(sinceLabel(null, NOW)).toBeNull();
  });
});

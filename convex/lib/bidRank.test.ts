import { describe, expect, it } from "vitest";

import { outranksBid } from "./bidRank";

describe("outranksBid", () => {
  const earlier = { amount: 100, timestamp: 1 };
  const later = { amount: 100, timestamp: 2 };

  it("ranks the higher amount first, whatever the tie mark", () => {
    const higher = { amount: 101, timestamp: 3 };
    const marked = { ...earlier, winsTie: true };

    expect(outranksBid(higher, marked)).toBe(true);
    expect(outranksBid(marked, higher)).toBe(false);
  });

  it("ranks the earlier of two equal bids first", () => {
    expect(outranksBid(earlier, later)).toBe(true);
    expect(outranksBid(later, earlier)).toBe(false);
  });

  it("ranks the automatic reply above the bid it ties", () => {
    const reply = { ...later, winsTie: true };

    expect(outranksBid(reply, earlier)).toBe(true);
    expect(outranksBid(earlier, reply)).toBe(false);
  });
});

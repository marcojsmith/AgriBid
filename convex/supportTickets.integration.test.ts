/// <reference types="vite/client" />

/**
 * Integration coverage for `support.getMyTickets` against the real Convex
 * query engine (convex-test). The unit tests mock `countQuery`, which hid that
 * the page and the count shared one query object: `paginate()` closes it, the
 * count then threw, and the catch returned an empty list for every user.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.*s");

const USER = "user_ticket_owner";
const OTHER = "user_someone_else";
const NOW = Date.now();

describe("support.getMyTickets", () => {
  it("returns the caller's tickets, newest update first, with a total", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert("profiles", {
        userId: USER,
        role: "buyer",
        isVerified: false,
        createdAt: NOW,
        updatedAt: NOW,
      });
      for (const [userId, subject, updatedAt] of [
        [USER, "Older", NOW - 2000],
        [USER, "Newer", NOW - 1000],
        [OTHER, "Not mine", NOW],
      ] as const) {
        await ctx.db.insert("supportTickets", {
          userId,
          subject,
          message: "Help",
          status: "open",
          priority: "low",
          createdAt: updatedAt,
          updatedAt,
        });
      }
    });

    const result = await t
      .withIdentity({ subject: USER })
      .query(api.support.getMyTickets, {
        paginationOpts: { numItems: 10, cursor: null },
      });

    expect(result.page.map((ticket) => ticket.subject)).toEqual([
      "Newer",
      "Older",
    ]);
    expect(result.totalCount).toBe(2);
    expect(result.isDone).toBe(true);
  });
});

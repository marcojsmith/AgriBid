/**
 * What the real `usePaginatedQuery` does when the server refuses a page
 * cursor, as after a sale opens or with a tab left open across a deploy.
 */

import { act, renderHook } from "@testing-library/react";
import { ConvexProvider, usePaginatedQuery } from "convex/react";
import type { ConvexReactClient } from "convex/react";
import { ConvexError } from "convex/values";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";

/** The two ways a refused cursor reaches the client. */
const errors = [
  [
    "an old offset cursor",
    new ConvexError({
      isConvexSystemError: true,
      paginationError: "InvalidCursor",
      message: "InvalidCursor",
    }),
  ],
  [
    "a cursor of another query",
    new Error("InvalidCursor: the cursor is for a different query"),
  ],
] as const;

/**
 * A client whose first-page result hands out a cursor the server then refuses.
 *
 * @param error - What the refused page throws
 * @returns The client
 */
function refusingClient(error: Error): ConvexReactClient {
  return {
    logger: { warn: vi.fn(), log: vi.fn(), error: vi.fn() },
    watchQuery: (
      _query: unknown,
      args: { paginationOpts: { cursor: string | null } }
    ) => ({
      onUpdate: () => vi.fn(),
      journal: () => undefined,
      localQueryResult: () => {
        if (args.paginationOpts.cursor !== null) throw error;
        return { page: ["first"], isDone: false, continueCursor: "48" };
      },
    }),
  } as unknown as ConvexReactClient;
}

describe("a refused page cursor", () => {
  it.each(errors)(
    "%s restarts the list from page one",
    async (_name, error) => {
      const client = refusingClient(error);
      const { result } = renderHook(
        () =>
          usePaginatedQuery(
            api.auctions.getActiveLots,
            {},
            { initialNumItems: 1 }
          ),
        {
          wrapper: ({ children }: { children: ReactNode }) => (
            <ConvexProvider client={client}>{children}</ConvexProvider>
          ),
        }
      );
      expect(result.current.results).toEqual(["first"]);

      await act(async () => {
        result.current.loadMore(1);
      });

      // No error reaches the page, and page one is there again.
      expect(result.current.results).toEqual(["first"]);
      expect(result.current.status).toBe("CanLoadMore");
    }
  );
});

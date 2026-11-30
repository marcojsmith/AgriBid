import { describe, it, expect, vi, beforeEach } from "vitest";
import { ConvexError } from "convex/values";

import {
  getConversationsHandler,
  getMessagesHandler,
  markReadHandler,
  getUnreadConversationCountHandler,
} from "./messages";
import * as auth from "./lib/auth";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

vi.mock("./lib/auth", () => ({
  getAuthenticatedUserId: vi.fn(),
}));

interface MockDb {
  get: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  query: ReturnType<typeof vi.fn>;
}

type MockMutationCtx = {
  db: MockDb;
} & Partial<MutationCtx>;

type MockQueryCtx = {
  db: MockDb;
} & Partial<QueryCtx>;

const setupMockCtx = (tables: Record<string, unknown>) => {
  const tableQueries = new Map(Object.entries(tables));
  const mockDb: MockDb = {
    get: vi.fn(),
    insert: vi.fn(),
    patch: vi.fn(),
    query: vi.fn((table: string) => {
      const tableQuery = tableQueries.get(table);
      if (!tableQuery) {
        throw new Error(`Unexpected table queried: ${table}`);
      }
      return tableQuery;
    }),
  };
  return { db: mockDb } as unknown as MockMutationCtx & MockQueryCtx;
};

/**
 * Chainable index-range builder used to run the index callbacks the production
 * code hands to `withIndex`. Convex builds the range synchronously, so the
 * double does the same.
 */
interface MockIndexBuilder {
  eq: (field: string, value: unknown) => MockIndexBuilder;
  gte: (field: string, value: unknown) => MockIndexBuilder;
  lte: (field: string, value: unknown) => MockIndexBuilder;
}

const createIndexBuilder = (): MockIndexBuilder => {
  const builder: MockIndexBuilder = {
    eq: () => builder,
    gte: () => builder,
    lte: () => builder,
  };
  return builder;
};

/**
 * Gives a query double a `withIndex` that invokes the index callback and
 * returns the same query, so index expressions are exercised.
 *
 * @param query - Query double to attach the runner to
 * @returns The same query double
 */
const withIndexRunner = <T extends { withIndex: ReturnType<typeof vi.fn> }>(
  query: T
): T => {
  query.withIndex = vi.fn(
    (_indexName: string, cb?: (q: MockIndexBuilder) => unknown) => {
      if (cb) cb(createIndexBuilder());
      return query;
    }
  );
  return query;
};

describe("getConversations query", () => {
  let mockCtx: MockQueryCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("should return buyer- and seller-side conversations with unread counts", async () => {
    const buyerSideConversation = {
      _id: "conv_as_buyer",
      _creationTime: 100,
      buyerId: "user_me",
      sellerId: "user_seller",
      auctionId: undefined,
      lastMessageAt: 2000,
      createdAt: 100,
    };
    const sellerSideConversation = {
      _id: "conv_as_seller",
      _creationTime: 200,
      buyerId: "user_buyer",
      sellerId: "user_me",
      auctionId: "auction9",
      lastMessageAt: 1000,
      createdAt: 200,
    };

    const recentChain = {
      order: vi.fn().mockReturnThis(),
      first: vi
        .fn()
        .mockResolvedValueOnce({ content: "Hello there" })
        .mockResolvedValueOnce({ content: "Is it available" }),
    };
    const readChain = {
      take: vi
        .fn()
        .mockResolvedValueOnce([
          { senderId: "user_seller", isRead: false },
          { senderId: "user_me", isRead: false },
        ])
        .mockResolvedValueOnce([{ senderId: "user_buyer", isRead: false }]),
    };

    const conversationsQuery = {
      withIndex: vi.fn((indexName: string) => {
        if (indexName === "by_buyer") {
          return {
            order: vi.fn().mockReturnThis(),
            take: vi.fn().mockResolvedValue([buyerSideConversation]),
          };
        }
        return {
          order: vi.fn().mockReturnThis(),
          take: vi.fn().mockResolvedValue([sellerSideConversation]),
        };
      }),
    };

    const messagesQuery = {
      withIndex: vi.fn((indexName: string) =>
        indexName === "by_conversation_read" ? readChain : recentChain
      ),
    };

    const profilesQuery = withIndexRunner({
      withIndex: vi.fn(),
      unique: vi
        .fn()
        .mockResolvedValueOnce({ userId: "user_seller", name: "Seph Seller" })
        .mockResolvedValueOnce({ userId: "user_buyer", name: "Ben Buyer" }),
    });

    mockCtx = setupMockCtx({
      conversations: conversationsQuery,
      messages: messagesQuery,
      profiles: profilesQuery,
    });
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_me");

    const result = await getConversationsHandler(
      mockCtx as unknown as QueryCtx,
      { paginationOpts: { numItems: 20, cursor: null } }
    );

    expect(conversationsQuery.withIndex).toHaveBeenCalledWith(
      "by_buyer",
      expect.any(Function)
    );
    expect(conversationsQuery.withIndex).toHaveBeenCalledWith(
      "by_seller",
      expect.any(Function)
    );
    expect(result.isDone).toBe(true);
    expect(result.continueCursor).toBe("");
    expect(result.page).toHaveLength(2);
    expect(result.page[0]).toMatchObject({
      _id: "conv_as_buyer",
      otherParticipantId: "user_seller",
      otherParticipantName: "Seph Seller",
      lastMessagePreview: "Hello there",
      unreadCount: 1,
    });
    expect(result.page[1]).toMatchObject({
      _id: "conv_as_seller",
      otherParticipantId: "user_buyer",
      otherParticipantName: "Ben Buyer",
      lastMessagePreview: "Is it available",
      unreadCount: 1,
    });
  });

  it("should sort conversations by lastMessageAt descending regardless of side", async () => {
    const newerSellerSide = {
      _id: "conv_seller_new",
      _creationTime: 1,
      buyerId: "user_buyer",
      sellerId: "user_me",
      lastMessageAt: 5000,
    };
    const olderBuyerSide = {
      _id: "conv_buyer_old",
      _creationTime: 2,
      buyerId: "user_me",
      sellerId: "user_seller",
      lastMessageAt: 1000,
    };

    const conversationsQuery = {
      withIndex: vi.fn(
        (indexName: string, cb?: (q: MockIndexBuilder) => unknown) => {
          if (cb) cb(createIndexBuilder());
          if (indexName === "by_buyer") {
            return {
              order: vi.fn().mockReturnThis(),
              take: vi.fn().mockResolvedValue([olderBuyerSide]),
            };
          }
          return {
            order: vi.fn().mockReturnThis(),
            take: vi.fn().mockResolvedValue([newerSellerSide]),
          };
        }
      ),
    };

    const messagesQuery = {
      withIndex: vi.fn(
        (indexName: string, cb?: (q: MockIndexBuilder) => unknown) => {
          if (cb) cb(createIndexBuilder());
          if (indexName === "by_conversation_read") {
            return { take: vi.fn().mockResolvedValue([]) };
          }
          return {
            order: vi.fn().mockReturnThis(),
            first: vi.fn().mockResolvedValue(null),
          };
        }
      ),
    };

    const profilesQuery = withIndexRunner({
      withIndex: vi.fn(),
      unique: vi.fn().mockResolvedValue(null),
    });

    mockCtx = setupMockCtx({
      conversations: conversationsQuery,
      messages: messagesQuery,
      profiles: profilesQuery,
    });
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_me");

    const result = await getConversationsHandler(
      mockCtx as unknown as QueryCtx,
      { paginationOpts: { numItems: 20, cursor: null } }
    );

    expect(result.page.map((c) => c._id)).toEqual([
      "conv_seller_new",
      "conv_buyer_old",
    ]);
    expect(conversationsQuery.withIndex).toHaveBeenCalledWith(
      "by_buyer",
      expect.any(Function)
    );
    expect(conversationsQuery.withIndex).toHaveBeenCalledWith(
      "by_seller",
      expect.any(Function)
    );
    expect(messagesQuery.withIndex).toHaveBeenCalledWith(
      "by_conversation",
      expect.any(Function)
    );
    expect(messagesQuery.withIndex).toHaveBeenCalledWith(
      "by_conversation_read",
      expect.any(Function)
    );
  });

  it("should return an empty page when the caller has no conversations", async () => {
    const conversationsQuery = {
      withIndex: vi.fn(() => ({
        order: vi.fn().mockReturnThis(),
        take: vi.fn().mockResolvedValue([]),
      })),
    };

    mockCtx = setupMockCtx({
      conversations: conversationsQuery,
    });
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_me");

    const result = await getConversationsHandler(
      mockCtx as unknown as QueryCtx,
      { paginationOpts: { numItems: 20, cursor: null } }
    );

    expect(result.page).toEqual([]);
    expect(result.isDone).toBe(true);
  });
});

describe("getMessages query", () => {
  let mockCtx: MockQueryCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  const setupCtx = (conversation: unknown) => {
    const messagesQuery = withIndexRunner({
      withIndex: vi.fn(),
      order: vi.fn().mockReturnThis(),
      paginate: vi.fn().mockResolvedValue({
        page: [
          {
            _id: "msg2",
            _creationTime: 200,
            conversationId: "conv123",
            senderId: "user_seller",
            content: "Yes, still available",
            isRead: true,
            createdAt: 200,
          },
          {
            _id: "msg1",
            _creationTime: 100,
            conversationId: "conv123",
            senderId: "user_buyer",
            content: "Is it available?",
            isRead: true,
            createdAt: 100,
          },
        ],
        isDone: false,
        continueCursor: "cursor1",
      }),
    });

    mockCtx = setupMockCtx({
      messages: messagesQuery,
    });
    mockCtx.db.get.mockResolvedValue(conversation);
    return { messagesQuery };
  };

  it("should return a paginated page of messages with isMine flags", async () => {
    setupCtx({
      _id: "conv123",
      buyerId: "user_buyer",
      sellerId: "user_seller",
    });
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_buyer");

    const result = await getMessagesHandler(mockCtx as unknown as QueryCtx, {
      conversationId: "conv123" as Id<"conversations">,
      paginationOpts: { numItems: 30, cursor: null },
    });

    expect(result.page).toHaveLength(2);
    expect(result.page[0]).toMatchObject({
      _id: "msg2",
      senderId: "user_seller",
      isMine: false,
    });
    expect(result.page[1]).toMatchObject({
      _id: "msg1",
      senderId: "user_buyer",
      isMine: true,
    });
    expect(result.isDone).toBe(false);
    expect(result.continueCursor).toBe("cursor1");
  });

  it("should reject a non-participant", async () => {
    setupCtx({ _id: "conv123", buyerId: "user_a", sellerId: "user_b" });
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_outsider");

    await expect(
      getMessagesHandler(mockCtx as unknown as QueryCtx, {
        conversationId: "conv123" as Id<"conversations">,
        paginationOpts: { numItems: 30, cursor: null },
      })
    ).rejects.toThrow("You are not a participant in this conversation");
  });

  it("should reject when the conversation does not exist", async () => {
    setupCtx(null);
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_buyer");

    await expect(
      getMessagesHandler(mockCtx as unknown as QueryCtx, {
        conversationId: "conv_missing" as Id<"conversations">,
        paginationOpts: { numItems: 30, cursor: null },
      })
    ).rejects.toThrow(ConvexError);
  });
});

describe("markRead mutation", () => {
  let mockCtx: MockMutationCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  const setupCtx = (conversation: unknown, unreadMessages: unknown[]) => {
    const messagesQuery = withIndexRunner({
      withIndex: vi.fn(),
      take: vi.fn().mockResolvedValue(unreadMessages),
    });
    mockCtx = setupMockCtx({
      messages: messagesQuery,
    });
    mockCtx.db.get.mockResolvedValue(conversation);
  };

  it("should mark only the other party's unread messages as read", async () => {
    setupCtx(
      { _id: "conv123", buyerId: "user_buyer", sellerId: "user_seller" },
      [
        { _id: "m1", senderId: "user_seller", isRead: false },
        { _id: "m2", senderId: "user_buyer", isRead: false },
        { _id: "m3", senderId: "user_seller", isRead: false },
      ]
    );
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_buyer");

    const result = await markReadHandler(mockCtx as unknown as MutationCtx, {
      conversationId: "conv123" as Id<"conversations">,
    });

    expect(result).toEqual({ success: true, markedCount: 2 });
    expect(mockCtx.db.patch).toHaveBeenCalledTimes(2);
    expect(mockCtx.db.patch).toHaveBeenCalledWith("messages", "m1", {
      isRead: true,
    });
    expect(mockCtx.db.patch).toHaveBeenCalledWith("messages", "m3", {
      isRead: true,
    });
    expect(mockCtx.db.patch).not.toHaveBeenCalledWith("messages", "m2", {
      isRead: true,
    });
  });

  it("should succeed with zero marked messages when nothing is unread", async () => {
    setupCtx(
      { _id: "conv123", buyerId: "user_buyer", sellerId: "user_seller" },
      []
    );
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_buyer");

    const result = await markReadHandler(mockCtx as unknown as MutationCtx, {
      conversationId: "conv123" as Id<"conversations">,
    });

    expect(result).toEqual({ success: true, markedCount: 0 });
    expect(mockCtx.db.patch).not.toHaveBeenCalled();
  });

  it("should reject a non-participant", async () => {
    setupCtx({ _id: "conv123", buyerId: "user_a", sellerId: "user_b" }, []);
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_outsider");

    await expect(
      markReadHandler(mockCtx as unknown as MutationCtx, {
        conversationId: "conv123" as Id<"conversations">,
      })
    ).rejects.toThrow("You are not a participant in this conversation");
  });
});

describe("getUnreadConversationCount query", () => {
  let mockCtx: MockQueryCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  /** Chainable stand-in for Convex's index filter builder. */
  interface MockIndexFilter {
    eq: (field: string, value: string | boolean) => MockIndexFilter;
  }

  /** Records the index predicates the handler builds for both sides. */
  const conversationIndexFilter: MockIndexFilter & {
    eq: ReturnType<typeof vi.fn>;
  } = (() => {
    const filter = {
      eq: vi.fn(() => filter),
    };
    return filter;
  })();

  const setupCtx = (
    buyerSideConversations: unknown[],
    sellerSideConversations: unknown[],
    unreadByConversation: Map<string, unknown[]>
  ) => {
    const buyerChain = {
      order: vi.fn().mockReturnThis(),
      take: vi.fn().mockResolvedValue(buyerSideConversations),
    };
    const sellerChain = {
      order: vi.fn().mockReturnThis(),
      take: vi.fn().mockResolvedValue(sellerSideConversations),
    };
    const conversationsQuery = {
      withIndex: vi.fn(
        (indexName: string, cb?: (q: MockIndexFilter) => unknown) => {
          if (cb) cb(conversationIndexFilter);
          return indexName === "by_buyer" ? buyerChain : sellerChain;
        }
      ),
    };

    // The handler runs one by_conversation_read lookup per conversation, so
    // the returned chain is bound to the conversationId captured from the
    // filter builder instead of a mockResolvedValueOnce queue.
    const messagesQuery = {
      withIndex: vi.fn(
        (_indexName: string, buildFilter: (q: MockIndexFilter) => unknown) => {
          let conversationId = "";
          const mockFilter: MockIndexFilter = {
            eq: (field, value) => {
              if (field === "conversationId" && typeof value === "string") {
                conversationId = value;
              }
              return mockFilter;
            },
          };
          buildFilter(mockFilter);
          return {
            take: vi
              .fn()
              .mockResolvedValue(
                unreadByConversation.get(conversationId) ?? []
              ),
          };
        }
      ),
    };

    mockCtx = setupMockCtx({
      conversations: conversationsQuery,
      messages: messagesQuery,
    });
    return { conversationsQuery, messagesQuery, buyerChain, sellerChain };
  };

  it("should count conversations with unread messages from the other participant across both sides", async () => {
    const { conversationsQuery, messagesQuery, buyerChain, sellerChain } =
      setupCtx(
        [
          {
            _id: "conv_as_buyer",
            buyerId: "user_me",
            sellerId: "user_seller",
            lastMessageAt: 2000,
            createdAt: 100,
          },
        ],
        [
          {
            _id: "conv_as_seller",
            buyerId: "user_buyer",
            sellerId: "user_me",
            lastMessageAt: 1000,
            createdAt: 200,
          },
        ],
        new Map<string, unknown[]>([
          // Multiple unread in one conversation still count that conversation once.
          [
            "conv_as_buyer",
            [
              { senderId: "user_seller", isRead: false },
              { senderId: "user_me", isRead: false },
            ],
          ],
          ["conv_as_seller", [{ senderId: "user_buyer", isRead: false }]],
        ])
      );
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_me");

    const result = await getUnreadConversationCountHandler(
      mockCtx as unknown as QueryCtx
    );

    expect(result).toBe(2);
    expect(conversationsQuery.withIndex).toHaveBeenCalledWith(
      "by_buyer",
      expect.any(Function)
    );
    expect(conversationsQuery.withIndex).toHaveBeenCalledWith(
      "by_seller",
      expect.any(Function)
    );
    // Newest conversations per side must be fetched (matching
    // getConversationsHandler), not the oldest 100.
    expect(buyerChain.order).toHaveBeenCalledWith("desc");
    expect(sellerChain.order).toHaveBeenCalledWith("desc");
    expect(messagesQuery.withIndex).toHaveBeenCalledWith(
      "by_conversation_read",
      expect.any(Function)
    );
    expect(conversationIndexFilter.eq).toHaveBeenCalledWith(
      "buyerId",
      "user_me"
    );
    expect(conversationIndexFilter.eq).toHaveBeenCalledWith(
      "sellerId",
      "user_me"
    );
  });

  it("should ignore unread messages sent by the caller", async () => {
    setupCtx(
      [
        {
          _id: "conv1",
          buyerId: "user_me",
          sellerId: "user_seller",
          lastMessageAt: 1000,
          createdAt: 100,
        },
      ],
      [],
      new Map<string, unknown[]>([
        ["conv1", [{ senderId: "user_me", isRead: false }]],
      ])
    );
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_me");

    const result = await getUnreadConversationCountHandler(
      mockCtx as unknown as QueryCtx
    );

    expect(result).toBe(0);
  });

  it("should return 0 when the caller has no conversations", async () => {
    const { messagesQuery } = setupCtx([], [], new Map());
    vi.mocked(auth.getAuthenticatedUserId).mockResolvedValue("user_me");

    const result = await getUnreadConversationCountHandler(
      mockCtx as unknown as QueryCtx
    );

    expect(result).toBe(0);
    expect(messagesQuery.withIndex).not.toHaveBeenCalled();
  });
});

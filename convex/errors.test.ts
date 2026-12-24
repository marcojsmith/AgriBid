import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from "vitest";
import { getFunctionName } from "convex/server";

import {
  generateFingerprint,
  sanitizeAdditionalInfo,
  sanitizeText,
  submitErrorReportHandler,
  getErrorReportsHandler,
  getErrorReportStatsHandler,
  processErrorReportsHandler,
  processErrorReportsAction,
  getErrorReports,
  getPendingReportsToProcess,
  updateReportStatus,
  isGitHubReportingEnabledProxy,
  getGitHubConfigProxy,
} from "./errors";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import * as settings from "./admin/settings";
import * as auth from "./lib/auth";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

vi.mock("./admin/settings", () => ({
  getGitHubConfig: vi.fn(),
  isGitHubReportingEnabled: vi.fn(),
}));

vi.mock("./lib/auth", () => ({
  requireAdmin: vi.fn(),
  getAuthUser: vi.fn().mockResolvedValue(null),
}));

// Properly typed mock database to satisfy strict linting
interface MockDatabase {
  insert: Mock;
  patch: Mock;
  query: Mock;
}

const createMockCtx = (db: MockDatabase): MutationCtx => {
  return {
    db: { get: vi.fn(), ...db } as unknown as MutationCtx["db"],
  } as MutationCtx;
};

const createMockQueryCtx = (db: MockDatabase): QueryCtx => {
  return { db: db as unknown as QueryCtx["db"] } as QueryCtx;
};

const createMockInternalCtx = createMockCtx;

/**
 * A query before the totals backfill: no marker, so the stats recount.
 *
 * @param reports - The rows the recount reads
 * @returns The mock query
 */
const recountQuery = (reports: unknown[]) => ({
  withIndex: () => ({ first: vi.fn().mockResolvedValue(null) }),
  collect: vi.fn().mockResolvedValue(reports),
});

describe("Errors Backend", () => {
  const now = Date.now();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    global.fetch = vi.fn();
    (auth.getAuthUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: "u1",
      email: "admin@test.com",
      name: "Admin User",
      image: null,
      role: "admin",
      _creationTime: now,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("generateFingerprint", () => {
    it("should generate consistent fingerprint for same error", () => {
      const f1 = generateFingerprint(
        "TypeError",
        "Cannot read properties of undefined (reading 'foo')",
        null
      );
      const f2 = generateFingerprint(
        "TypeError",
        "Cannot read properties of undefined (reading 'foo')"
      );
      expect(f1).toBe(f2);
    });

    it("should normalize messages", () => {
      const f1 = generateFingerprint("TypeError", "Error 123");
      const f2 = generateFingerprint("TypeError", "Error   123!");
      expect(f1).toBe(f2);
    });

    it("should include top frame if available", () => {
      const stack = `TypeError: Cannot read properties of undefined (reading 'foo')
    at Object.<anonymous> (/app/src/test.ts:10:15)
    at Module._compile (node:internal/modules/cjs/loader:1356:14)`;

      const f1 = generateFingerprint("TypeError", "Test", stack);
      expect(f1).toBe("TypeError:test:Object.<anonymous>");
    });

    it("should skip empty lines and random garbage in stack trace", () => {
      const stack = `TypeError: Something went wrong
      
      random line that does not start with at or TypeError
      at MyFunction (/app/src/test.ts:1:1)`;

      const f1 = generateFingerprint("TypeError", "Test", stack);
      expect(f1).toBe("TypeError:test:MyFunction");
    });

    it("covers no stack trace case", () => {
      expect(generateFingerprint("Error", "Message")).toBe("Error:message:");
    });

    it("covers non-standard stack frame format", () => {
      const stack = "Error: msg\n  at /path/to/file.ts:1:1"; // No function name
      expect(generateFingerprint("Error", "msg", stack)).toBe(
        "Error:msg:/path/to/file.ts:1:1"
      );
    });

    it("skips non-matching lines in stack trace", () => {
      const stack =
        "Random line\nTypeError: Specific Error\nAnother line\nat MyFunc (file.ts:1:1)";
      expect(generateFingerprint("Error", "msg", stack)).toBe(
        "Error:msg:MyFunc"
      );
    });

    it("covers non-matching at lines branch", () => {
      // Test the "continue" branch for lines that don't start with "at " or "TypeError"
      const stack = "Just some text\nMore text";
      expect(generateFingerprint("Error", "msg", stack)).toBe("Error:msg:");
    });
  });

  describe("sanitizeText", () => {
    it("redacts email addresses", () => {
      expect(sanitizeText("failed for user@example.com during signup")).toBe(
        "failed for [redacted-email] during signup"
      );
    });

    it("redacts JWT tokens", () => {
      const jwt = ["a".repeat(25), "b".repeat(25), "c".repeat(25)].join(".");
      expect(sanitizeText(`auth error: ${jwt}`)).toBe(
        "auth error: [redacted-token]"
      );
    });

    it("redacts sk_live API keys", () => {
      const key = `sk_live_${"a".repeat(25)}`;
      expect(sanitizeText(`stripe error ${key}`)).toBe(
        "stripe error [redacted-token]"
      );
    });

    it("redacts Bearer tokens", () => {
      const token = "a".repeat(25);
      expect(sanitizeText(`Bearer ${token}`)).toBe("[redacted-token]");
    });

    it("redacts card numbers", () => {
      expect(sanitizeText("payment failed for 4111 1111 1111 1111")).toBe(
        "payment failed for [redacted-card]"
      );
      expect(sanitizeText("payment failed for 4111-1111-1111-1111")).toBe(
        "payment failed for [redacted-card]"
      );
    });

    it("leaves clean text unchanged", () => {
      const clean =
        "Cannot read properties of undefined (reading 'foo') at Object.<anonymous> (/app/src/test.ts:10:15)";
      expect(sanitizeText(clean)).toBe(clean);
    });
  });

  describe("sanitizeAdditionalInfo", () => {
    it("sanitizes string values and passes numbers through", () => {
      expect(
        sanitizeAdditionalInfo({
          note: "retry for user@example.com",
          attemptCount: 3,
        })
      ).toEqual({
        note: "retry for [redacted-email]",
        attemptCount: 3,
      });
    });

    it("returns undefined as-is", () => {
      expect(sanitizeAdditionalInfo(undefined)).toBeUndefined();
    });
  });

  describe("submitErrorReport", () => {
    const setupMockCtx = (
      existingReports: Partial<Doc<"errorReports">>[] = []
    ) => {
      const mockQ = {
        eq: vi.fn().mockReturnThis(),
        neq: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        field: vi.fn((f: unknown) => f),
      };
      const queryMock = {
        withIndex: vi.fn((_name: string, cb?: (q: unknown) => unknown) => {
          if (typeof cb === "function") cb(mockQ);
          return queryMock;
        }),
        filter: vi.fn((cb?: (q: unknown) => unknown) => {
          if (typeof cb === "function") cb(mockQ);
          return queryMock;
        }),
        collect: vi.fn().mockResolvedValue(existingReports),
        take: vi.fn().mockResolvedValue(existingReports),
      };
      const mockDb: MockDatabase = {
        insert: vi.fn().mockResolvedValue("new_id"),
        patch: vi.fn().mockResolvedValue(undefined),
        query: vi.fn().mockReturnValue(queryMock),
      };
      return Object.assign(createMockCtx(mockDb), { mockQ, queryMock });
    };

    it("looks up duplicates with a by_fingerprint index range", async () => {
      const mockCtx = setupMockCtx([]);

      await submitErrorReportHandler(mockCtx, {
        errorType: "Error",
        errorMessage: "Indexed lookup",
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: now },
      });

      expect(mockCtx.queryMock.withIndex).toHaveBeenCalledWith(
        "by_fingerprint",
        expect.any(Function)
      );
      expect(mockCtx.mockQ.eq).toHaveBeenCalledWith(
        "fingerprint",
        generateFingerprint("Error", "Indexed lookup")
      );
      expect(mockCtx.queryMock.filter).not.toHaveBeenCalled();
    });

    it("should create a new report if no duplicate exists", async () => {
      const mockCtx = setupMockCtx([]);
      const args = {
        errorType: "Error",
        errorMessage: "New error",
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: now },
        userId: "test-user-id",
      };

      const result = await submitErrorReportHandler(mockCtx, args);

      expect(result.success).toBe(true);
      expect(result.isDuplicate).toBe(false);
      expect(result.instanceCount).toBe(1);
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "errorReports",
        expect.objectContaining({
          errorType: "Error",
          errorMessage: "New error",
          userId: "u1",
          instanceCount: 1,
        })
      );
    });

    it("should increment instanceCount if duplicate exists within 24h", async () => {
      const existing = {
        _id: "existing_id" as Id<"errorReports">,
        fingerprint: generateFingerprint("Error", "Duplicate"),
        instanceCount: 5,
        lastOccurredAt: now - 1000,
        userId: "old_user",
      };
      const mockCtx = setupMockCtx([existing]);

      const args = {
        errorType: "Error",
        errorMessage: "Duplicate",
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: now },
        userId: "new_user",
      };

      const result = await submitErrorReportHandler(mockCtx, args);

      expect(result.success).toBe(true);
      expect(result.isDuplicate).toBe(true);
      expect(result.instanceCount).toBe(6);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "errorReports",
        "existing_id",
        expect.objectContaining({
          instanceCount: 6,
          userId: "u1",
        })
      );
    });

    it("should increment instanceCount if duplicate exists within 24h", async () => {
      const existing = {
        _id: "existing_id" as Id<"errorReports">,
        fingerprint: generateFingerprint("Error", "Duplicate"),
        instanceCount: 5,
        lastOccurredAt: now - 1000,
        userId: "old_user",
      };
      const mockCtx = setupMockCtx([existing]);

      const args = {
        errorType: "Error",
        errorMessage: "Duplicate",
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: now },
        userId: "new_user",
      };

      const result = await submitErrorReportHandler(mockCtx, args);

      expect(result.success).toBe(true);
      expect(result.isDuplicate).toBe(true);
      expect(result.instanceCount).toBe(6);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "errorReports",
        "existing_id",
        expect.objectContaining({
          instanceCount: 6,
          userId: "u1",
        })
      );
    });

    it("should redact sensitive patterns before storage", async () => {
      const mockCtx = setupMockCtx([]);
      const jwt = ["a".repeat(25), "b".repeat(25), "c".repeat(25)].join(".");
      const args = {
        errorType: "Error",
        errorMessage: "failed for user@example.com 4111 1111 1111 1111",
        stackTrace: `Error: token ${jwt}\n    at fn (/app/src/test.ts:1:1)`,
        additionalInfo: {
          note: "contact admin@example.com",
          retries: 2,
        },
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: now },
      };

      const result = await submitErrorReportHandler(mockCtx, args);

      expect(result.success).toBe(true);
      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "errorReports",
        expect.objectContaining({
          errorMessage: "failed for [redacted-email] [redacted-card]",
          stackTrace: `Error: token [redacted-token]\n    at fn (/app/src/test.ts:1:1)`,
          additionalInfo: {
            note: "contact [redacted-email]",
            retries: 2,
          },
        })
      );
    });

    it("should not modify clean messages during storage", async () => {
      const mockCtx = setupMockCtx([]);
      const args = {
        errorType: "TypeError",
        errorMessage: "Cannot read properties of undefined (reading 'foo')",
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: now },
      };

      await submitErrorReportHandler(mockCtx, args);

      expect(mockCtx.db.insert).toHaveBeenCalledWith(
        "errorReports",
        expect.objectContaining({
          errorMessage: "Cannot read properties of undefined (reading 'foo')",
        })
      );
    });

    it("should handle existing reports older than 24h as new", async () => {
      const existing = {
        _id: "old_id" as Id<"errorReports">,
        fingerprint: generateFingerprint("Error", "Old"),
        instanceCount: 1,
        lastOccurredAt: now - (TWENTY_FOUR_HOURS_MS + 1000),
      };
      const mockCtx = setupMockCtx([existing]);

      const args = {
        errorType: "Error",
        errorMessage: "Old",
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: now },
      };

      const result = await submitErrorReportHandler(mockCtx, args);
      expect(result.isDuplicate).toBe(false);
      expect(mockCtx.db.insert).toHaveBeenCalled();
    });
  });

  describe("getErrorReports", () => {
    it("should return reports for admin", async () => {
      const mockReports = [
        {
          _id: "1",
          status: "pending" as const,
          errorMessage: "Error 1",
          instanceCount: 1,
          lastOccurredAt: 123,
          _creationTime: 123,
          fingerprint: "f1",
          errorType: "T1",
        },
      ];
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() => ({
          order: vi.fn(() => ({
            take: vi.fn().mockResolvedValue(mockReports),
          })),
        })),
      };
      const mockCtx = createMockQueryCtx(mockDb);

      const result = await getErrorReportsHandler(mockCtx, { limit: 10 });
      expect(result.reports).toHaveLength(1);
      expect(result.reports[0].errorMessage).toBe("Error 1");
    });

    it("should filter by status and use default limit", async () => {
      const mockTake = vi.fn().mockResolvedValue([]);
      const mockOrder = vi.fn(() => ({ take: mockTake }));
      const mockFilter = vi.fn(() => ({ order: mockOrder }));
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() => ({
          filter: mockFilter,
          order: mockOrder,
        })),
      };
      const mockCtx = createMockQueryCtx(mockDb);

      // Test with status
      await getErrorReportsHandler(mockCtx, { status: "completed" });
      expect(mockFilter).toHaveBeenCalled();

      // Test default limit
      await getErrorReportsHandler(mockCtx, {});
      expect(mockTake).toHaveBeenCalledWith(50);
    });
  });

  describe("getErrorReportStats", () => {
    it("should return counts for each status fully", async () => {
      const mockReports = [
        { status: "pending" },
        { status: "processing" },
        { status: "completed" },
        { status: "failed" },
      ];
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() => recountQuery(mockReports)),
      };
      const mockCtx = createMockQueryCtx(mockDb);

      const result = await getErrorReportStatsHandler(mockCtx);
      expect(result).toEqual({
        pending: 1,
        processing: 1,
        completed: 1,
        failed: 1,
        total: 4,
      });
    });
  });

  describe("processErrorReports", () => {
    const setupMockCtx = (
      pendingReports: Partial<Doc<"errorReports">>[] = []
    ) => {
      const mockQ = {
        eq: vi.fn().mockReturnThis(),
        neq: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        field: vi.fn((f: unknown) => f),
      };
      const queryMock = {
        withIndex: vi.fn((_name: string, cb?: (q: unknown) => unknown) => {
          if (typeof cb === "function") cb(mockQ);
          return queryMock;
        }),
        filter: vi.fn((cb?: (q: unknown) => unknown) => {
          if (typeof cb === "function") cb(mockQ);
          return queryMock;
        }),
        take: vi.fn().mockResolvedValue(pendingReports),
      };
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn().mockResolvedValue(undefined),
        query: vi.fn().mockReturnValue(queryMock),
      };
      return createMockInternalCtx(mockDb);
    };

    it("should skip if disabled or config missing", async () => {
      // Disabled
      vi.mocked(settings.isGitHubReportingEnabled).mockResolvedValue(false);
      const mockCtxDisabled = setupMockCtx();
      let result = await processErrorReportsHandler(mockCtxDisabled);
      expect(result.processed).toBe(0);

      // Config missing token
      vi.mocked(settings.isGitHubReportingEnabled).mockResolvedValue(true);
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: null,
        repoOwner: "owner",
        repoName: "repo",
        labels: "bug",
      });
      const mockCtxMissingToken = setupMockCtx();
      result = await processErrorReportsHandler(mockCtxMissingToken);
      expect(result.processed).toBe(0);

      // Config missing repoOwner
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: "token",
        repoOwner: null,
        repoName: "repo",
        labels: "bug",
      });
      result = await processErrorReportsHandler(setupMockCtx());
      expect(result.processed).toBe(0);
    });

    it("should skip if repoOwner or repoName is missing", async () => {
      vi.mocked(settings.isGitHubReportingEnabled).mockResolvedValue(true);

      // Missing repoName
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: "t",
        repoOwner: "o",
        repoName: null,
        labels: "b",
      });
      let result = await processErrorReportsHandler(setupMockCtx([]));
      expect(result.processed).toBe(0);

      // Missing repoOwner
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: "t",
        repoOwner: null,
        repoName: "r",
        labels: "b",
      });
      result = await processErrorReportsHandler(setupMockCtx([]));
      expect(result.processed).toBe(0);
    });

    it("should process pending reports and handle GitHub actions", async () => {
      vi.mocked(settings.isGitHubReportingEnabled).mockResolvedValue(true);
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: "token",
        repoOwner: "owner",
        repoName: "repo",
        labels: "bug",
      });

      const mockReports: Partial<Doc<"errorReports">>[] = [
        // New issue
        {
          _id: "r1" as Id<"errorReports">,
          status: "pending" as const,
          errorType: "TypeError",
          errorMessage: "New error",
          instanceCount: 1,
          breadcrumbs: [{ timestamp: now, type: "t", description: "d" }],
          metadata: { url: "u", userAgent: "ua", timestamp: now },
        },
        // Comment on existing
        {
          _id: "r2" as Id<"errorReports">,
          status: "pending" as const,
          errorType: "TypeError",
          errorMessage: "Duplicate error",
          instanceCount: 2,
          githubIssueNumber: 123,
          breadcrumbs: [],
          metadata: { url: "u", userAgent: "ua", timestamp: now },
          lastOccurredAt: now,
        },
      ];
      const mockCtx = setupMockCtx(mockReports);

      vi.mocked(global.fetch).mockImplementation((url) => {
        if (
          (url instanceof Request ? url.url : url.toString()).includes(
            "comments"
          )
        ) {
          return Promise.resolve({ ok: true } as Response);
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ number: 456, html_url: "h456" }),
        } as Response);
      });

      const promise = processErrorReportsHandler(mockCtx);
      await vi.advanceTimersByTimeAsync(1000); // 2 reports * 500ms
      const result = await promise;

      expect(result.processed).toBe(2);
      expect(result.created).toBe(1);
      expect(result.commented).toBe(1);
      expect(mockCtx.db.patch).toHaveBeenCalledWith(
        "errorReports",
        "r1",
        expect.objectContaining({
          status: "completed",
          githubIssueUrl: "h456",
          githubIssueNumber: 456,
        })
      );
    });

    it("should reset status to pending on 403 or 429 GitHub API response", async () => {
      vi.mocked(settings.isGitHubReportingEnabled).mockResolvedValue(true);
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: "t",
        repoOwner: "o",
        repoName: "r",
        labels: "b",
      });

      const report = {
        _id: "r1" as Id<"errorReports">,
        status: "pending" as const,
        errorType: "E",
        errorMessage: "M",
        instanceCount: 1,
        breadcrumbs: [],
        metadata: { url: "u", userAgent: "ua", timestamp: now },
      };
      const mockCtx = setupMockCtx([report]);

      // Mock rate limit
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: () => Promise.resolve("Rate Limit Exceeded"),
      } as Response);

      const promise = processErrorReportsHandler(mockCtx);
      await vi.advanceTimersByTimeAsync(500);
      await promise;

      expect(mockCtx.db.patch).toHaveBeenCalledWith("errorReports", "r1", {
        status: "pending",
      });
    });

    it("should handle GitHub API errors", async () => {
      vi.mocked(settings.isGitHubReportingEnabled).mockResolvedValue(true);
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: "t",
        repoOwner: "o",
        repoName: "r",
        labels: "b",
      });

      const report = {
        _id: "r1" as Id<"errorReports">,
        status: "pending" as const,
        errorType: "E",
        errorMessage: "M",
        instanceCount: 1,
        breadcrumbs: [],
        metadata: { url: "u", userAgent: "ua", timestamp: now },
      };
      const mockCtx = setupMockCtx([report]);

      // General error (500)
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: () => Promise.resolve("Error"),
      } as Response);

      const promise = processErrorReportsHandler(mockCtx);
      await vi.advanceTimersByTimeAsync(500);
      const result = await promise;
      expect(result.failed).toBe(1);
      expect(mockCtx.db.patch).toHaveBeenCalledWith("errorReports", "r1", {
        status: "failed",
      });
    });

    it("should throw error when comment request fails with non-ok response", async () => {
      vi.mocked(settings.isGitHubReportingEnabled).mockResolvedValue(true);
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: "t",
        repoOwner: "o",
        repoName: "r",
        labels: "b",
      });

      const report = {
        _id: "r1" as Id<"errorReports">,
        status: "pending" as const,
        errorType: "E",
        errorMessage: "M",
        instanceCount: 1,
        githubIssueNumber: 123,
        breadcrumbs: [],
        metadata: { url: "u", userAgent: "ua", timestamp: now },
        lastOccurredAt: now,
      };
      const mockCtx = setupMockCtx([report]);

      // Mock first fetch for issues to return not found (so it goes to comment path)
      // and second fetch for comments to return non-ok
      vi.mocked(global.fetch).mockImplementation((url) => {
        const urlStr = url instanceof Request ? url.url : url.toString();
        if (urlStr.includes("comments")) {
          return Promise.resolve({
            ok: false,
            status: 500,
            text: () => Promise.resolve("Comment failed"),
          } as Response);
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ number: 123, html_url: "h123" }),
        } as Response);
      });

      const promise = processErrorReportsHandler(mockCtx);
      await vi.advanceTimersByTimeAsync(500);
      const result = await promise;

      expect(result.failed).toBe(1);
      expect(mockCtx.db.patch).toHaveBeenCalledWith("errorReports", "r1", {
        status: "failed",
      });
    });

    it("should call take with BATCH_SIZE limit", async () => {
      vi.mocked(settings.isGitHubReportingEnabled).mockResolvedValue(true);
      vi.mocked(settings.getGitHubConfig).mockResolvedValue({
        enabled: true,
        token: "t",
        repoOwner: "o",
        repoName: "r",
        labels: "b",
      });

      const mockReports = Array.from({ length: 10 }, (_, i) => ({
        _id: `r${String(i)}` as Id<"errorReports">,
        status: "pending" as const,
        errorType: "E",
        errorMessage: `M${String(i)}`,
        instanceCount: 1,
        breadcrumbs: [],
        metadata: { url: "u", userAgent: "ua", timestamp: now },
      }));

      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn().mockResolvedValue(undefined),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            filter: vi.fn(() => ({
              take: vi.fn().mockImplementation((limit: number) => {
                return Promise.resolve(mockReports.slice(0, limit));
              }),
            })),
          })),
        })),
      };
      const mockCtx = createMockInternalCtx(mockDb);

      vi.mocked(global.fetch).mockImplementation(() => {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ number: 1, html_url: "h1" }),
        } as Response);
      });

      const promise = processErrorReportsHandler(mockCtx);
      await vi.advanceTimersByTimeAsync(2500);
      const result = await promise;

      expect(result.processed).toBe(5);
    });
  });

  describe("processErrorReportsAction", () => {
    interface GitHubConfig {
      enabled: boolean;
      token: string | null;
      repoOwner: string | null;
      repoName: string | null;
      labels: string | null;
    }

    const defaultConfig: GitHubConfig = {
      enabled: true,
      token: "token",
      repoOwner: "owner",
      repoName: "repo",
      labels: "bug,auto-reported",
    };

    const makeReport = (
      overrides: Partial<Doc<"errorReports">> = {}
    ): Doc<"errorReports"> => ({
      _id: "r1" as Id<"errorReports">,
      _creationTime: now,
      fingerprint: "fp",
      status: "pending",
      errorType: "TypeError",
      errorMessage: "Something broke",
      stackTrace: "Error: boom\n    at fn (file.ts:1:1)",
      userId: "u1",
      userRole: "admin",
      additionalInfo: { retries: 2 },
      breadcrumbs: [{ timestamp: now, type: "click", description: "clicked" }],
      metadata: { url: "https://example.com", userAgent: "ua", timestamp: now },
      githubIssueUrl: undefined,
      githubIssueNumber: undefined,
      instanceCount: 1,
      lastOccurredAt: now,
      createdAt: now,
      errorMessageNormalized: "something broke",
      ...overrides,
    });

    const setupActionCtx = (
      options: {
        enabled?: boolean;
        config?: GitHubConfig;
        pendingReports?: Doc<"errorReports">[];
      } = {}
    ) => {
      const {
        enabled = true,
        config = defaultConfig,
        pendingReports = [],
      } = options;

      const runQuery = vi.fn((fn: unknown) => {
        const name = getFunctionName(fn as never);
        if (name === "errors:isGitHubReportingEnabledProxy") {
          return Promise.resolve(enabled);
        }
        if (name === "errors:getGitHubConfigProxy") {
          return Promise.resolve(config);
        }
        throw new Error(`Unexpected query reference: ${name}`);
      });

      const runMutation = vi.fn((fn: unknown) => {
        const name = getFunctionName(fn as never);
        if (name === "errors:getPendingReportsToProcess") {
          return Promise.resolve(pendingReports);
        }
        if (name === "errors:updateReportStatus") {
          return Promise.resolve(undefined);
        }
        throw new Error(`Unexpected mutation reference: ${name}`);
      });

      const ctx = { runQuery, runMutation } as unknown as ActionCtx;
      return { ctx, runQuery, runMutation };
    };

    const invoke = async (ctx: ActionCtx) =>
      await (
        processErrorReportsAction as unknown as {
          _handler: (ctx: ActionCtx) => Promise<{
            processed: number;
            created: number;
            commented: number;
            failed: number;
          }>;
        }
      )._handler(ctx);

    const statusUpdates = (runMutation: Mock) =>
      runMutation.mock.calls
        .filter(
          ([fn]) => getFunctionName(fn as never) === "errors:updateReportStatus"
        )
        .map(
          ([, args]) =>
            args as {
              id: Id<"errorReports">;
              status: string;
              githubIssueUrl?: string;
              githubIssueNumber?: number;
            }
        );

    it("returns zeros without fetching when GitHub reporting is disabled", async () => {
      const { ctx } = setupActionCtx({ enabled: false });

      const result = await invoke(ctx);

      expect(result).toEqual({
        processed: 0,
        created: 0,
        commented: 0,
        failed: 0,
      });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("returns zeros without fetching when config is incomplete", async () => {
      const { ctx } = setupActionCtx({
        config: { ...defaultConfig, token: null },
      });

      const result = await invoke(ctx);

      expect(result).toEqual({
        processed: 0,
        created: 0,
        commented: 0,
        failed: 0,
      });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("returns zeros without fetching when there are no pending reports", async () => {
      const { ctx, runMutation } = setupActionCtx({ pendingReports: [] });

      const result = await invoke(ctx);

      expect(result).toEqual({
        processed: 0,
        created: 0,
        commented: 0,
        failed: 0,
      });
      expect(global.fetch).not.toHaveBeenCalled();
      expect(statusUpdates(runMutation)).toEqual([]);
    });

    it("creates a new issue and marks the report completed", async () => {
      const { ctx, runMutation } = setupActionCtx({
        pendingReports: [makeReport()],
      });
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            number: 42,
            html_url: "https://github.com/owner/repo/issues/42",
          }),
      } as Response);

      const result = await invoke(ctx);

      expect(global.fetch).toHaveBeenCalledWith(
        "https://api.github.com/repos/owner/repo/issues",
        expect.objectContaining({ method: "POST" })
      );
      expect(result).toEqual({
        processed: 1,
        created: 1,
        commented: 0,
        failed: 0,
      });
      expect(statusUpdates(runMutation)).toEqual([
        {
          id: "r1",
          status: "completed",
          githubIssueUrl: "https://github.com/owner/repo/issues/42",
          githubIssueNumber: 42,
        },
      ]);
    });

    it("resets a new issue to pending when GitHub rate limits the request", async () => {
      const { ctx, runMutation } = setupActionCtx({
        pendingReports: [makeReport()],
      });
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: () => Promise.resolve("rate limited"),
      } as Response);

      const result = await invoke(ctx);

      expect(result).toEqual({
        processed: 0,
        created: 0,
        commented: 0,
        failed: 1,
      });
      expect(statusUpdates(runMutation)).toEqual([
        { id: "r1", status: "pending" },
      ]);
    });

    it("marks a new issue as failed on other GitHub errors", async () => {
      const { ctx, runMutation } = setupActionCtx({
        pendingReports: [makeReport()],
      });
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: () => Promise.resolve("server error"),
      } as Response);
      const consoleSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      const result = await invoke(ctx);

      expect(result).toEqual({
        processed: 0,
        created: 0,
        commented: 0,
        failed: 1,
      });
      expect(statusUpdates(runMutation)).toEqual([
        { id: "r1", status: "failed" },
      ]);
      expect(consoleSpy).toHaveBeenCalled();
    });

    it("adds a comment to an existing issue and marks it completed", async () => {
      const { ctx, runMutation } = setupActionCtx({
        pendingReports: [makeReport({ githubIssueNumber: 123 })],
      });
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
      } as Response);

      const result = await invoke(ctx);

      expect(global.fetch).toHaveBeenCalledWith(
        "https://api.github.com/repos/owner/repo/issues/123/comments",
        expect.objectContaining({ method: "POST" })
      );
      expect(result).toEqual({
        processed: 1,
        created: 0,
        commented: 1,
        failed: 0,
      });
      expect(statusUpdates(runMutation)).toEqual([
        { id: "r1", status: "completed" },
      ]);
    });

    it("resets an existing issue to pending when comments are rate limited", async () => {
      const { ctx, runMutation } = setupActionCtx({
        pendingReports: [makeReport({ githubIssueNumber: 123 })],
      });
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 403,
        text: () => Promise.resolve("forbidden"),
      } as Response);

      const result = await invoke(ctx);

      expect(result).toEqual({
        processed: 0,
        created: 0,
        commented: 0,
        failed: 1,
      });
      expect(statusUpdates(runMutation)).toEqual([
        { id: "r1", status: "pending" },
      ]);
    });

    it("marks an existing issue as failed on other comment errors", async () => {
      const { ctx, runMutation } = setupActionCtx({
        pendingReports: [makeReport({ githubIssueNumber: 123 })],
      });
      vi.mocked(global.fetch).mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: () => Promise.resolve("comment failed"),
      } as Response);
      const consoleSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      const result = await invoke(ctx);

      expect(result).toEqual({
        processed: 0,
        created: 0,
        commented: 0,
        failed: 1,
      });
      expect(statusUpdates(runMutation)).toEqual([
        { id: "r1", status: "failed" },
      ]);
      expect(consoleSpy).toHaveBeenCalled();
    });

    it("processes multiple pending reports in a single call", async () => {
      const { ctx, runMutation } = setupActionCtx({
        pendingReports: [
          makeReport({ _id: "r1" as Id<"errorReports"> }),
          makeReport({
            _id: "r2" as Id<"errorReports">,
            githubIssueNumber: 7,
          }),
        ],
      });
      vi.mocked(global.fetch).mockImplementation((url) => {
        const urlStr = url instanceof Request ? url.url : url.toString();
        if (urlStr.includes("comments")) {
          return Promise.resolve({ ok: true } as Response);
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ number: 99, html_url: "h99" }),
        } as Response);
      });

      const result = await invoke(ctx);

      expect(result).toEqual({
        processed: 2,
        created: 1,
        commented: 1,
        failed: 0,
      });
      expect(statusUpdates(runMutation)).toEqual([
        {
          id: "r1",
          status: "completed",
          githubIssueUrl: "h99",
          githubIssueNumber: 99,
        },
        { id: "r2", status: "completed" },
      ]);
    });
  });

  describe("Entry Points Coverage", () => {
    it("getErrorReportsHandler should handle missing status", async () => {
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() => ({
          order: vi.fn(() => ({
            take: vi.fn().mockResolvedValue([]),
          })),
        })),
      };
      const mockCtx = createMockQueryCtx(mockDb);
      const result = await getErrorReportsHandler(mockCtx, { limit: 10 });
      expect(result.reports).toEqual([]);
    });

    it("getErrorReportStatsHandler should return stats", async () => {
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() =>
          recountQuery([{ status: "pending" }, { status: "completed" }])
        ),
      };
      const mockCtx = createMockQueryCtx(mockDb);
      const result = await getErrorReportStatsHandler(mockCtx);
      expect(result.total).toBe(2);
      expect(result.pending).toBe(1);
      expect(result.completed).toBe(1);
    });

    it("getErrorReportsHandler filters by the requested status", async () => {
      const filterBuilder = {
        eq: vi.fn(() => filterBuilder),
        field: vi.fn((f: string) => f),
      };
      const queryMock = {
        filter: vi.fn((cb?: (q: typeof filterBuilder) => unknown) => {
          if (cb) cb(filterBuilder);
          return queryMock;
        }),
        order: vi.fn(() => queryMock),
        take: vi.fn().mockResolvedValue([]),
      };
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() => queryMock),
      };
      const mockCtx = createMockQueryCtx(mockDb);

      await getErrorReportsHandler(mockCtx, { status: "failed", limit: 5 });

      expect(queryMock.filter).toHaveBeenCalledWith(expect.any(Function));
      expect(filterBuilder.field).toHaveBeenCalledWith("status");
      expect(filterBuilder.eq).toHaveBeenCalledWith("status", "failed");
      expect(queryMock.take).toHaveBeenCalledWith(5);
    });

    it("getErrorReports entry point delegates to the handler", async () => {
      const reports = [
        {
          _id: "r1" as Id<"errorReports">,
          _creationTime: 1,
          fingerprint: "fp",
          status: "pending" as const,
          errorType: "TypeError",
          errorMessage: "boom",
        },
      ];
      const queryMock = {
        order: vi.fn(() => queryMock),
        take: vi.fn().mockResolvedValue(reports),
      };
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() => queryMock),
      };
      const mockCtx = createMockQueryCtx(mockDb);

      const result = await (
        getErrorReports as unknown as {
          _handler: (
            ctx: QueryCtx,
            args: { limit?: number }
          ) => Promise<{ reports: { fingerprint: string }[] }>;
        }
      )._handler(mockCtx, { limit: 1 });

      expect(queryMock.take).toHaveBeenCalledWith(1);
      expect(result.reports).toHaveLength(1);
      expect(result.reports[0]?.fingerprint).toBe("fp");
    });

    it("getPendingReportsToProcess marks the fetched batch as processing", async () => {
      const queryMock = {
        withIndex: vi.fn(() => queryMock),
        filter: vi.fn(() => queryMock),
        take: vi.fn().mockResolvedValue([{ _id: "r1" }, { _id: "r2" }]),
      };
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn().mockResolvedValue(undefined),
        query: vi.fn(() => queryMock),
      };
      const mockCtx = createMockInternalCtx(mockDb);

      const result = await (
        getPendingReportsToProcess as unknown as {
          _handler: (ctx: MutationCtx) => Promise<{ _id: string }[]>;
        }
      )._handler(mockCtx);

      expect(queryMock.withIndex).toHaveBeenCalledWith("by_status");
      expect(queryMock.take).toHaveBeenCalled();
      expect(result).toHaveLength(2);
      expect(mockDb.patch).toHaveBeenCalledWith("errorReports", "r1", {
        status: "processing",
      });
      expect(mockDb.patch).toHaveBeenCalledWith("errorReports", "r2", {
        status: "processing",
      });
    });

    it("updateReportStatus patches the GitHub bookkeeping fields", async () => {
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn().mockResolvedValue(undefined),
        query: vi.fn(),
      };
      const mockCtx = createMockInternalCtx(mockDb);

      await (
        updateReportStatus as unknown as {
          _handler: (
            ctx: MutationCtx,
            args: {
              id: Id<"errorReports">;
              status: string;
              githubIssueUrl?: string;
              githubIssueNumber?: number;
            }
          ) => Promise<void>;
        }
      )._handler(mockCtx, {
        id: "r1" as Id<"errorReports">,
        status: "completed",
        githubIssueUrl: "https://github.com/o/r/issues/1",
        githubIssueNumber: 1,
      });

      expect(mockDb.patch).toHaveBeenCalledWith("errorReports", "r1", {
        status: "completed",
        githubIssueUrl: "https://github.com/o/r/issues/1",
        githubIssueNumber: 1,
      });
    });

    it("the GitHub config proxies forward to the real settings helpers", async () => {
      const enabledSpy = vi
        .spyOn(settings, "isGitHubReportingEnabled")
        .mockResolvedValue(true);
      const configSpy = vi
        .spyOn(settings, "getGitHubConfig")
        .mockResolvedValue({
          enabled: true,
          token: "token",
          repoOwner: "owner",
          repoName: "repo",
          labels: null,
        });
      const mockCtx = createMockQueryCtx({
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(),
      });

      const enabled = await (
        isGitHubReportingEnabledProxy as unknown as {
          _handler: (ctx: QueryCtx) => Promise<boolean>;
        }
      )._handler(mockCtx);
      const config = await (
        getGitHubConfigProxy as unknown as {
          _handler: (ctx: QueryCtx) => Promise<{ repoName: string | null }>;
        }
      )._handler(mockCtx);

      expect(enabled).toBe(true);
      expect(config.repoName).toBe("repo");
      expect(enabledSpy).toHaveBeenCalledWith(mockCtx);
      expect(configSpy).toHaveBeenCalledWith(mockCtx);
      enabledSpy.mockRestore();
      configSpy.mockRestore();
    });

    it("submitErrorReportHandler rejects server validation errors", async () => {
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            collect: vi.fn().mockResolvedValue([]),
          })),
        })),
      };
      const mockCtx = createMockCtx(mockDb);

      const result = await submitErrorReportHandler(mockCtx, {
        errorType: "ConvexError",
        errorMessage: "You must be logged in to bid",
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: now },
      });

      expect(result).toEqual({
        success: false,
        isDuplicate: false,
        instanceCount: 0,
        reason: "validation_error",
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });
  });

  describe("Error report rate limiting", () => {
    // Runs last on purpose: checkRateLimit keeps a module-level cache, so
    // poisoning it here would make any later submission look rate limited.
    it("submitErrorReportHandler reports rate_limited once the window is full", async () => {
      // Move past the 5s rate-limit cache TTL so the window is re-counted.
      vi.setSystemTime(now + 60_000);
      const queryMock = {
        withIndex: vi.fn(() => queryMock),
        collect: vi
          .fn()
          .mockResolvedValue(
            Array.from({ length: 11 }, (_, i) => ({ _id: `r${String(i)}` }))
          ),
      };
      const mockDb: MockDatabase = {
        insert: vi.fn(),
        patch: vi.fn(),
        query: vi.fn(() => queryMock),
      };
      const mockCtx = createMockCtx(mockDb);

      const result = await submitErrorReportHandler(mockCtx, {
        errorType: "TypeError",
        errorMessage: "A brand new client side failure",
        breadcrumbs: [],
        metadata: { url: "test", userAgent: "test", timestamp: Date.now() },
      });

      expect(result).toEqual({
        success: false,
        isDuplicate: false,
        instanceCount: 0,
        reason: "rate_limited",
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });
  });
});

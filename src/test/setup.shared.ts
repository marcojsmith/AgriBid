/**
 * Setup for every test, DOM-free so the Node project (`convex/`, `api/`) can
 * use it. DOM-only setup belongs in `setup.ts`.
 */
import { vi } from "vitest";

/**
 * Creates a mock query result object for testing Convex queries.
 * @param results - Array of results to return
 * @returns Mock query object with chainable methods
 */
export const createMockQuery = (results: Record<string, unknown>[] = []) => ({
  collect: vi.fn().mockResolvedValue(results),
  unique: vi.fn(),
  withIndex: vi.fn().mockReturnThis(),
  filter: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  take: vi.fn().mockResolvedValue(results),
  first: vi.fn().mockResolvedValue(results[0]),
});

/**
 * Creates a mock mutation object for testing Convex mutations.
 * @returns Mock mutation object with mutate and mutateAsync methods
 */
export const createMockMutation = () => ({
  mutate: vi.fn(),
  mutateAsync: vi.fn().mockResolvedValue({ success: true }),
});

/**
 * Creates a mock Convex context object for testing.
 * @returns Mock context with auth, db, and storage
 */
export const createMockCtx = () => ({
  auth: {
    getUserIdentity: vi.fn(),
  },
  db: {
    get: vi.fn(),
    query: vi.fn(),
    insert: vi.fn().mockResolvedValue("newId"),
    patch: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  },
  storage: {
    getUrl: vi.fn(),
    getMetadata: vi.fn(),
  },
});

// Mock ConvexHttpClient for use in lib/error-reporter.ts
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    mutation = vi.fn().mockResolvedValue({ success: true });
    query = vi.fn().mockResolvedValue({});
  },
}));

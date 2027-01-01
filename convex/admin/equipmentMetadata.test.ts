import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { ConvexError } from "convex/values";

import {
  addEquipmentMakeHandler,
  addModelToMakeHandler,
  updateEquipmentMake,
  updateEquipmentMakeHandler,
  deleteEquipmentMakeHandler,
  removeModelFromMakeHandler,
  getAllEquipmentMetadataHandler,
} from "./equipmentMetadata";
import * as auth from "../lib/auth";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

vi.mock("../lib/auth", () => ({
  getCallerRole: vi.fn(),
  requireAdmin: vi.fn(),
  getAuthUser: vi.fn(),
  resolveUserId: vi.fn(),
}));

vi.mock("../admin_utils", () => ({
  logAudit: vi.fn(),
  updateCounter: vi.fn(),
  decryptPII: vi.fn(),
  encryptPII: vi.fn(),
}));

interface MockQueryChain {
  withIndex: Mock;
  filter: Mock;
  order: Mock;
  first: Mock;
  collect: Mock;
  paginate: Mock;
}

const createMockQuery = (): MockQueryChain => {
  const q: MockQueryChain = {
    withIndex: vi.fn((_idx: string, cb?: (q: unknown) => unknown) => {
      if (cb) cb({ eq: vi.fn().mockReturnThis() });
      return q;
    }),
    filter: vi.fn((cb?: (q: unknown) => unknown) => {
      if (cb)
        cb({
          eq: vi.fn().mockReturnThis(),
          or: vi.fn().mockReturnThis(),
          field: vi.fn().mockReturnThis(),
        });
      return q;
    }),
    order: vi.fn().mockReturnThis(),
    first: vi.fn(),
    collect: vi.fn(),
    paginate: vi.fn(),
  };
  return q;
};

const setupMockCtx = (
  mockQuery: Partial<MockQueryChain>,
  getResponse?: unknown
) => {
  const mockDb = {
    get: vi.fn().mockResolvedValue(getResponse),
    patch: vi.fn(),
    insert: vi.fn(),
    query: vi.fn(
      () => mockQuery as unknown as ReturnType<MutationCtx["db"]["query"]>
    ),
  };
  return {
    db: mockDb as unknown as MutationCtx["db"],
  } as unknown as MutationCtx;
};

const setupGetMockCtx = (metadataItems: unknown[]) => {
  const mockDb = {
    get: vi.fn((_table: string, id: string) => {
      if (id === "cat_1") return Promise.resolve({ name: "Tractors" });
      if (id === "cat_2") return Promise.resolve({ name: "Harvesters" });
      return Promise.resolve(null);
    }),
    query: vi.fn(() => {
      const q = createMockQuery();
      q.collect.mockResolvedValue(metadataItems);
      return q;
    }),
  };
  return {
    db: mockDb as unknown as MutationCtx["db"],
  } as unknown as MutationCtx;
};

describe("Equipment Metadata Backend", () => {
  let mockCtx: MutationCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("should create a new equipment make when called by admin", async () => {
    const mockQuery = createMockQuery();
    mockQuery.first.mockResolvedValue(null);
    mockCtx = setupMockCtx(mockQuery);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
    vi.mocked(mockCtx.db.insert).mockResolvedValue(
      "make_123" as Id<"equipmentMetadata">
    );

    const { logAudit } = await import("../admin_utils");

    const result = await addEquipmentMakeHandler(mockCtx, {
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
    });

    expect(result).toBe("make_123");
    expect(mockCtx.db.insert).toHaveBeenCalledWith(
      "equipmentMetadata",
      expect.objectContaining({
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_123",
        isActive: true,
      })
    );
    expect(logAudit).toHaveBeenCalledWith(
      mockCtx,
      expect.objectContaining({
        action: "EQUIPMENT_MAKE_CREATE",
        targetId: "make_123",
        targetType: "equipmentMetadata",
      })
    );
  });

  it("should add a model to an existing make", async () => {
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtx(mockQuery);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      _creationTime: Date.now(),
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    vi.mocked(mockCtx.db.get).mockResolvedValue(existingMake);

    await addModelToMakeHandler(mockCtx, {
      id: "make_123" as Id<"equipmentMetadata">,
      model: "7R",
    });

    expect(mockCtx.db.patch).toHaveBeenCalledWith(
      "equipmentMetadata",
      "make_123",
      expect.objectContaining({
        models: ["8R", "7R"],
      })
    );
  });

  it("should throw an error if a duplicate make name exists in the same category", async () => {
    const mockQuery = {
      withIndex: vi.fn().mockReturnThis(),
      filter: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue({
        _id: "make_456",
        make: "John Deere",
        isActive: true,
      }),
    };
    mockCtx = setupMockCtx(mockQuery);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      addEquipmentMakeHandler(mockCtx, {
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_123" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if make name is empty", async () => {
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtx(mockQuery);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      addEquipmentMakeHandler(mockCtx, {
        make: "   ",
        models: ["8R"],
        categoryId: "cat_123" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if no valid models provided", async () => {
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtx(mockQuery);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      addEquipmentMakeHandler(mockCtx, {
        make: "John Deere",
        models: ["   ", ""],
        categoryId: "cat_123" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should reactivate inactive make and merge models", async () => {
    const mockQuery = {
      withIndex: vi.fn().mockReturnThis(),
      filter: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue({
        _id: "make_inactive",
        make: "John Deere",
        models: ["6R"],
        isActive: false,
        categoryId: "cat_123",
      }),
    };
    mockCtx = setupMockCtx(mockQuery);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    const result = await addEquipmentMakeHandler(mockCtx, {
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
    });

    expect(result).toBe("make_inactive");
    expect(mockCtx.db.patch).toHaveBeenCalledWith(
      "equipmentMetadata",
      "make_inactive",
      expect.objectContaining({
        isActive: true,
        models: expect.arrayContaining(["6R", "8R"]) as unknown,
      })
    );
  });

  it("should throw error if model already exists", async () => {
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtx(mockQuery);

    const existingMake = {
      _id: "make_123",
      make: "John Deere",
      models: ["8R", "7R"],
      categoryId: "cat_123",
      isActive: true,
    };
    vi.mocked(mockCtx.db.get).mockResolvedValue(
      existingMake as unknown as Awaited<ReturnType<typeof mockCtx.db.get>>
    );

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      addModelToMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        model: "8R",
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if model name is empty", async () => {
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtx(mockQuery);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      addModelToMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        model: "   ",
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if make not found for addModel", async () => {
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtx(mockQuery);

    vi.mocked(mockCtx.db.get).mockResolvedValue(null);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      addModelToMakeHandler(mockCtx, {
        id: "make_nonexistent" as Id<"equipmentMetadata">,
        model: "8R",
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should reject non-admin users for addEquipmentMake", async () => {
    mockCtx = setupMockCtx({});
    vi.mocked(auth.getCallerRole).mockResolvedValue("user");
    await expect(
      addEquipmentMakeHandler(mockCtx, {
        make: "JD",
        models: ["8R"],
        categoryId: "cat1" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(/Unauthorized: Admin access required/);
  });

  it("should reject non-admin users for addModelToMake", async () => {
    mockCtx = setupMockCtx({});
    vi.mocked(auth.getCallerRole).mockResolvedValue("user");
    await expect(
      addModelToMakeHandler(mockCtx, {
        id: "m1" as Id<"equipmentMetadata">,
        model: "8R",
      })
    ).rejects.toThrow(/Unauthorized: Admin access required/);
  });
});

describe("updateEquipmentMake", () => {
  let mockCtx: MutationCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  const setupMockCtxWithQuery = (mockQuery: unknown, getResponse?: unknown) => {
    const mockDb = {
      get: vi.fn().mockResolvedValue(getResponse),
      patch: vi.fn(),
      query: vi.fn(() => mockQuery as ReturnType<MutationCtx["db"]["query"]>),
    };
    return {
      db: mockDb as unknown as MutationCtx["db"],
    } as unknown as MutationCtx;
  };

  it("should update equipment make successfully", async () => {
    const mockQuery = createMockQuery();
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    mockCtx = setupMockCtxWithQuery(mockQuery, existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    const { logAudit } = await import("../admin_utils");

    await updateEquipmentMakeHandler(mockCtx, {
      id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere Updated",
      models: ["8R", "7R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
    });

    expect(mockCtx.db.patch).toHaveBeenCalledWith(
      "equipmentMetadata",
      "make_123",
      expect.objectContaining({
        make: "John Deere Updated",
        models: ["8R", "7R"],
        categoryId: "cat_123",
      })
    );
    expect(logAudit).toHaveBeenCalledWith(
      mockCtx,
      expect.objectContaining({
        action: "EQUIPMENT_MAKE_UPDATE",
        targetId: "make_123",
        targetType: "equipmentMetadata",
      })
    );
  });

  it("should throw error if equipment make not found", async () => {
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtxWithQuery(mockQuery, null);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      updateEquipmentMakeHandler(mockCtx, {
        id: "make_nonexistent" as Id<"equipmentMetadata">,
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_123" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if make name is empty", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtxWithQuery(mockQuery, existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      updateEquipmentMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        make: "   ",
        models: ["8R"],
        categoryId: "cat_123" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if no valid models provided", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtxWithQuery(mockQuery, existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      updateEquipmentMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        make: "John Deere",
        models: ["   "],
        categoryId: "cat_123" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if duplicate make exists in same category", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    const mockQuery = {
      withIndex: vi.fn().mockReturnThis(),
      filter: vi.fn().mockReturnThis(),
      first: vi.fn().mockResolvedValue({
        _id: "make_456",
        make: "Case IH",
        isActive: true,
      }),
    };
    mockCtx = setupMockCtxWithQuery(mockQuery, existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      updateEquipmentMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        make: "Case IH",
        models: ["8R"],
        categoryId: "cat_123" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should not check for duplicates if make and category are unchanged", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtxWithQuery(mockQuery, existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await updateEquipmentMakeHandler(mockCtx, {
      id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere", // Unchanged
      models: ["8R", "New Model"],
      categoryId: "cat_123" as Id<"equipmentCategories">, // Unchanged
    });

    expect(mockQuery.withIndex).not.toHaveBeenCalled();
    expect(mockCtx.db.patch).toHaveBeenCalled();
  });

  it("accepts isActive in the public mutation's argument validator (#671)", () => {
    const registered = updateEquipmentMake as unknown as {
      exportArgs: () => string;
    };
    const exported = JSON.parse(registered.exportArgs()) as {
      value: { isActive?: { optional: boolean } };
    };
    expect(exported.value.isActive?.optional).toBe(true);
  });

  it("reactivates an inactive make when isActive is true", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: false,
    };
    const mockQuery = createMockQuery();
    mockQuery.first.mockResolvedValue(null);
    mockCtx = setupMockCtxWithQuery(mockQuery, existingMake);
    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await updateEquipmentMakeHandler(mockCtx, {
      id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    });

    expect(mockCtx.db.patch).toHaveBeenCalledWith(
      "equipmentMetadata",
      "make_123",
      expect.objectContaining({ isActive: true })
    );
    const { logAudit } = await import("../admin_utils");
    expect(logAudit).toHaveBeenCalledWith(
      mockCtx,
      expect.objectContaining({ action: "EQUIPMENT_MAKE_REACTIVATE" })
    );
  });

  it("rejects isActive false so deactivation stays on its audited path", async () => {
    mockCtx = setupMockCtxWithQuery(createMockQuery(), {
      _id: "make_123",
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123",
      isActive: true,
    });
    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      updateEquipmentMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_123" as Id<"equipmentCategories">,
        isActive: false,
      })
    ).rejects.toThrow(/deactivate/);
    expect(mockCtx.db.patch).not.toHaveBeenCalled();
  });

  it("refuses to reactivate when an active make with the same name and category exists", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: false,
    };
    const mockQuery = createMockQuery();
    mockQuery.first.mockResolvedValue({
      _id: "make_456",
      make: "John Deere",
      isActive: true,
    });
    mockCtx = setupMockCtxWithQuery(mockQuery, existingMake);
    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      updateEquipmentMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_123" as Id<"equipmentCategories">,
        isActive: true,
      })
    ).rejects.toThrow(/already exists/);
    expect(mockCtx.db.patch).not.toHaveBeenCalled();
  });

  it("leaves isActive alone when it is not passed", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: false,
    };
    mockCtx = setupMockCtxWithQuery(createMockQuery(), existingMake);
    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await updateEquipmentMakeHandler(mockCtx, {
      id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
    });

    const calls: unknown[][] = vi.mocked(mockCtx.db.patch).mock.calls;
    expect(calls[0]?.[2]).not.toHaveProperty("isActive");
  });

  it("should reject non-admin users", async () => {
    const mockQuery = createMockQuery();
    mockCtx = setupMockCtxWithQuery(mockQuery, {});

    vi.mocked(auth.getCallerRole).mockResolvedValue("user");

    await expect(
      updateEquipmentMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_123" as Id<"equipmentCategories">,
      })
    ).rejects.toThrow(/Unauthorized: Admin access required/);
  });
});

describe("deleteEquipmentMake", () => {
  let mockCtx: MutationCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  const setupMockCtxWithGet = (getResponse?: unknown) => {
    const mockDb = {
      get: vi.fn().mockResolvedValue(getResponse),
      patch: vi.fn(),
    };
    return {
      db: mockDb as unknown as MutationCtx["db"],
    } as unknown as MutationCtx;
  };

  it("should soft delete equipment make successfully", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    mockCtx = setupMockCtxWithGet(existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    const { logAudit } = await import("../admin_utils");

    await deleteEquipmentMakeHandler(mockCtx, {
      id: "make_123" as Id<"equipmentMetadata">,
    });

    expect(mockCtx.db.patch).toHaveBeenCalledWith(
      "equipmentMetadata",
      "make_123",
      expect.objectContaining({
        isActive: false,
      })
    );
    expect(logAudit).toHaveBeenCalledWith(
      mockCtx,
      expect.objectContaining({
        action: "EQUIPMENT_MAKE_DEACTIVATE",
        targetId: "make_123",
        targetType: "equipmentMetadata",
      })
    );
  });

  it("should throw error if equipment make not found", async () => {
    mockCtx = setupMockCtxWithGet(null);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      deleteEquipmentMakeHandler(mockCtx, {
        id: "make_nonexistent" as Id<"equipmentMetadata">,
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should reject non-admin users", async () => {
    mockCtx = setupMockCtxWithGet({});

    vi.mocked(auth.getCallerRole).mockResolvedValue("user");

    await expect(
      deleteEquipmentMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
      })
    ).rejects.toThrow(/Unauthorized: Admin access required/);
  });
});

describe("removeModelFromMake", () => {
  let mockCtx: MutationCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  const setupMockCtxWithGet = (getResponse?: unknown) => {
    const mockDb = {
      get: vi.fn().mockResolvedValue(getResponse),
      patch: vi.fn(),
    };
    return {
      db: mockDb as unknown as MutationCtx["db"],
    } as unknown as MutationCtx;
  };

  it("should remove model from make successfully", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R", "7R", "6R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    mockCtx = setupMockCtxWithGet(existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await removeModelFromMakeHandler(mockCtx, {
      id: "make_123" as Id<"equipmentMetadata">,
      model: "7R",
    });

    expect(mockCtx.db.patch).toHaveBeenCalledWith(
      "equipmentMetadata",
      "make_123",
      expect.objectContaining({
        models: ["8R", "6R"],
      })
    );
  });

  it("should throw error if equipment make not found", async () => {
    mockCtx = setupMockCtxWithGet(null);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      removeModelFromMakeHandler(mockCtx, {
        id: "make_nonexistent" as Id<"equipmentMetadata">,
        model: "8R",
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if model not found in make", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R", "7R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    mockCtx = setupMockCtxWithGet(existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      removeModelFromMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        model: "6R",
      })
    ).rejects.toThrow(ConvexError);
  });

  it("should throw error if trying to remove the last model", async () => {
    const existingMake = {
      _id: "make_123" as Id<"equipmentMetadata">,
      make: "John Deere",
      models: ["8R"],
      categoryId: "cat_123" as Id<"equipmentCategories">,
      isActive: true,
    };
    mockCtx = setupMockCtxWithGet(existingMake);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    await expect(
      removeModelFromMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        model: "8R",
      })
    ).rejects.toThrow(/must have at least one model/);
  });

  it("should reject non-admin users", async () => {
    mockCtx = setupMockCtxWithGet({});

    vi.mocked(auth.getCallerRole).mockResolvedValue("user");

    await expect(
      removeModelFromMakeHandler(mockCtx, {
        id: "make_123" as Id<"equipmentMetadata">,
        model: "8R",
      })
    ).rejects.toThrow(/Unauthorized: Admin access required/);
  });
});

describe("getAllEquipmentMetadata", () => {
  let mockCtx: MutationCtx;

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("should return active equipment metadata with category names", async () => {
    const metadataItems = [
      {
        _id: "meta_1",
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_1",
        isActive: true,
      },
      {
        _id: "meta_2",
        make: "Case IH",
        models: ["Magnum"],
        categoryId: "cat_2",
        isActive: true,
      },
    ];
    mockCtx = setupGetMockCtx(metadataItems);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    const result = await getAllEquipmentMetadataHandler(mockCtx, {});

    expect(result).toHaveLength(2);
    expect(result[0].categoryName).toBe("Tractors");
    expect(result[1].categoryName).toBe("Harvesters");
  });

  it("should include inactive items when requested", async () => {
    const metadataItems = [
      {
        _id: "meta_1",
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_1",
        isActive: true,
      },
      {
        _id: "meta_2",
        make: "Obsolete",
        models: ["Old"],
        categoryId: "cat_2",
        isActive: false,
      },
    ];
    mockCtx = setupGetMockCtx(metadataItems);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    const result = await getAllEquipmentMetadataHandler(mockCtx, {
      includeInactive: true,
    });

    expect(result).toHaveLength(2);
  });

  it("should handle missing category gracefully", async () => {
    const metadataItems = [
      {
        _id: "meta_1",
        make: "John Deere",
        models: ["8R"],
        categoryId: "cat_nonexistent",
        isActive: true,
      },
    ];
    mockCtx = setupGetMockCtx(metadataItems);

    vi.mocked(auth.getCallerRole).mockResolvedValue("admin");

    const result = await getAllEquipmentMetadataHandler(mockCtx, {});

    expect(result).toHaveLength(1);
    expect(result[0].categoryName).toBe("Unknown");
  });

  it("should reject non-admin users", async () => {
    mockCtx = setupMockCtx({});

    vi.mocked(auth.getCallerRole).mockResolvedValue("user");

    await expect(getAllEquipmentMetadataHandler(mockCtx, {})).rejects.toThrow(
      /Unauthorized: Admin access required/
    );
  });
});

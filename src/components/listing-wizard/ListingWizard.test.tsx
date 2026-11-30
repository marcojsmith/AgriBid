import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from "vitest";
import { MemoryRouter } from "react-router-dom";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";

import { useAuthRedirect } from "@/hooks/useAuthRedirect";

import { ListingWizard } from "./ListingWizard";

// Mock Convex API
vi.mock("convex/_generated/api", () => ({
  api: {
    auctions: {
      getCategories: { _path: "auctions:getCategories" },
      getEquipmentMetadata: { _path: "auctions:getEquipmentMetadata" },
      mutations: {
        create: {
          createLot: { _path: "auctions/mutations/create:createLot" },
          saveDraft: { _path: "auctions/mutations/create:saveDraft" },
          generateUploadUrl: {
            _path: "auctions/mutations/create:generateUploadUrl",
          },
        },
        delete: {
          deleteUpload: { _path: "auctions/mutations/delete:deleteUpload" },
        },
      },
    },
    lots: {
      mutations: {
        lifecycle: {
          submitLotForReview: {
            _path: "lots/mutations/lifecycle:submitLotForReview",
          },
        },
      },
    },
    admin: {
      platformSettings: {
        getPlatformSettings: {
          _path: "admin:platformSettings:getPlatformSettings",
        },
      },
      categories: {
        addCategory: { _path: "admin:categories:addCategory" },
        updateCategory: { _path: "admin:categories:updateCategory" },
        deleteCategory: { _path: "admin:categories:deleteCategory" },
      },
      equipmentMetadata: {
        addEquipmentMake: { _path: "admin:equipmentMetadata:addEquipmentMake" },
        updateEquipmentMake: {
          _path: "admin:equipmentMetadata:updateEquipmentMake",
        },
      },
    },
    errors: {
      submitErrorReport: { _path: "errors:submitErrorReport" },
    },
    sell: {
      getMyDraft: { _path: "sell:getMyDraft" },
    },
    uploads: {
      registerUpload: { _path: "uploads:registerUpload" },
    },
  },
}));

/** What `sell.getMyDraft` returns for a lot opened from My listings. */
const { draftState } = vi.hoisted(() => {
  const state: { value: unknown } = { value: undefined };
  return { draftState: state };
});

// Mock Convex hooks
vi.mock("convex/react", () => ({
  useQuery: (
    apiFunc: { _path?: string } | null | undefined,
    args?: unknown
  ) => {
    const path = apiFunc?._path ?? "";
    if (path === "sell:getMyDraft") {
      return args === "skip" ? undefined : draftState.value;
    }
    if (path === "auctions:getCategories") {
      return [{ _id: "cat1", name: "Tractor", isActive: true }];
    }
    if (path === "admin:platformSettings:getPlatformSettings") {
      // One photo keeps the step-by-step flow tests short; the minimum-photo
      // rule itself is covered in useListingForm.test.tsx.
      return { minPhotosPerLot: 1 };
    }
    return [];
  },
  usePaginatedQuery: (apiFunc: { _path?: string } | null | undefined) => {
    const path = apiFunc?._path ?? "";
    if (path === "auctions:getEquipmentMetadata") {
      return {
        results: [
          {
            _id: "m1",
            make: "John Deere",
            models: ["6155R"],
            categoryId: "cat1",
          },
        ],
        status: "Exhausted",
        loadMore: vi.fn(),
      };
    }
    return { results: [], status: "Exhausted", loadMore: vi.fn() };
  },
  useMutation: vi.fn(),
}));

// Mock auth client and redirect
vi.mock("@/hooks/useAuthRedirect", () => ({
  useAuthRedirect: vi.fn(),
}));

// Mock sonner
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

// Mock useSearchParams
const mockSetSearchParams = vi.fn();
const mockSearchParams = new URLSearchParams();

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useSearchParams: () => [mockSearchParams, mockSetSearchParams],
    MemoryRouter: actual.MemoryRouter,
    Link: actual.Link,
  };
});

const originalFetch = global.fetch;

describe("ListingWizard Full Coverage", () => {
  const mockCreateAuction = vi.fn();
  const mockSaveDraft = vi.fn();
  const mockSubmitForReview = vi.fn();
  const mockEnsureAuthenticated = vi.fn().mockReturnValue(true);

  beforeEach(() => {
    mockSearchParams.delete("edit");
    draftState.value = undefined;
    localStorage.clear();
    mockEnsureAuthenticated.mockReturnValue(true);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ storageId: "test-storage-id" }),
    });

    (useMutation as Mock).mockImplementation((apiFunc: { _path: string }) => {
      const path = apiFunc._path;
      if (path === "auctions/mutations/create:createLot")
        return mockCreateAuction;
      if (path === "auctions/mutations/create:saveDraft") return mockSaveDraft;
      if (path === "lots/mutations/lifecycle:submitLotForReview")
        return mockSubmitForReview;
      if (path === "auctions/mutations/create:generateUploadUrl")
        return vi.fn().mockResolvedValue("http://upload.url");
      return vi.fn();
    });

    (useAuthRedirect as Mock).mockReturnValue({
      ensureAuthenticated: mockEnsureAuthenticated,
      isPending: false,
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.clearAllMocks();
  });

  const renderWizard = () =>
    render(
      <MemoryRouter>
        <ListingWizard />
      </MemoryRouter>
    );

  const fillStep1 = () => {
    fireEvent.change(screen.getByLabelText(/Listing Title/i), {
      target: { value: "Test Title" },
    });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. 2026/i), {
      target: { value: "2024" },
    });
    fireEvent.change(screen.getByPlaceholderText(/Johannesburg/i), {
      target: { value: "Pretoria" },
    });
    fireEvent.change(screen.getByLabelText(/Province/i), {
      target: { value: "gauteng" },
    });
    fireEvent.change(screen.getByLabelText(/Operating Hours/i), {
      target: { value: "100" },
    });
    fireEvent.change(screen.getByLabelText(/Equipment Description/i), {
      target: { value: "Desc" },
    });
  };

  const fillAllSteps = async () => {
    // Step 1: General Info
    fillStep1();
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));

    // Step 2: Tech Specs
    await screen.findByText(/Tractor/i);
    fireEvent.click(screen.getByText(/Tractor/i));
    fireEvent.click(screen.getByText(/John Deere/i));
    fireEvent.click(screen.getByText(/6155R/i));
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));

    // Step 3: Condition
    const yesButtons = await screen.findAllByRole("button", { name: /yes/i });
    yesButtons.forEach((btn) => fireEvent.click(btn));
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));

    // Step 4: Media
    const file = new File(["(⌐□_□)"], "front.png", { type: "image/png" });
    const frontInput = screen.getByLabelText(
      /Upload image for slot Front 45° View/i
    );
    fireEvent.change(frontInput, { target: { files: [file] } });
    await screen.findByText(/FRONT 45° VIEW \(UPLOADED\)/i);
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));

    // Step 5: Pricing
    fireEvent.change(screen.getByLabelText(/Starting Price \(R\)/i), {
      target: { value: "1000" },
    });
    fireEvent.change(screen.getByLabelText(/Reserve Price \(R\)/i), {
      target: { value: "2000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
  };

  it("handles localStorage corruption", () => {
    localStorage.setItem("agribid_listing_draft", "invalid-json");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {
      // intentional no-op: suppress expected draft parse failure logging
    });
    renderWizard();
    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining("Failed to parse saved draft"),
      expect.any(Error)
    );
    expect(screen.getByText(/Step 1 of 6/i)).toBeInTheDocument();
    spy.mockRestore();
  });

  it("handles save draft without categoryId (local only)", async () => {
    renderWizard();
    fillStep1(); // Fill to ensure valid data for auto-save if needed

    const saveBtn = screen.getByRole("button", { name: /Save Draft/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Draft saved successfully!");
    });
  });

  it("handles save draft with categoryId (server sync)", async () => {
    renderWizard();
    fillStep1();
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
    await screen.findByText(/Tractor/i);
    fireEvent.click(screen.getByText(/Tractor/i)); // sets categoryId

    mockSaveDraft.mockResolvedValue("new-auction-id");
    fireEvent.click(screen.getByRole("button", { name: /Save Draft/i }));

    await waitFor(() => {
      expect(mockSaveDraft).toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith("Draft saved successfully!");
    });
  });

  it("handles save draft error", async () => {
    renderWizard();
    fillStep1();
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
    await screen.findByText(/Tractor/i);
    fireEvent.click(screen.getByText(/Tractor/i));

    mockSaveDraft.mockRejectedValue(new Error("Save Failed"));
    fireEvent.click(screen.getByRole("button", { name: /Save Draft/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Save Failed");
    });
  });

  it("submits a new auction successfully", async () => {
    renderWizard();
    await fillAllSteps();

    await screen.findByText(/Review & Submit/i);

    mockCreateAuction.mockResolvedValue({ success: true });
    fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));

    await waitFor(() => {
      expect(mockCreateAuction).toHaveBeenCalled();
      expect(screen.getByText(/Submission Received/i)).toBeInTheDocument();
    });
  });

  it("passes specs and kept photo angles to createLot", async () => {
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({
        powerKw: 150,
        drive: "4wd",
        transmission: " CVT ",
        imageAngles: { "test-storage-id": "front", stale: "rear" },
      })
    );
    renderWizard();
    await fillAllSteps();
    await screen.findByText(/Review & Submit/i);

    mockCreateAuction.mockResolvedValue({ success: true });
    fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));

    await waitFor(() => {
      expect(mockCreateAuction).toHaveBeenCalledWith(
        expect.objectContaining({
          powerKw: 150,
          drive: "4wd",
          transmission: "CVT",
          imageAngles: { "test-storage-id": "front" },
        })
      );
    });
  });

  it("passes specs to saveDraft", async () => {
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({ categoryId: "cat1", serialNumber: "SN42" })
    );
    renderWizard();
    mockSaveDraft.mockResolvedValue("draft-1");
    // A hydrated draft reads "Saved" until a field is edited.
    fireEvent.change(screen.getByLabelText(/Listing Title/i), {
      target: { value: "Edited" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Draft/i }));

    await waitFor(() => {
      expect(mockSaveDraft).toHaveBeenCalledWith(
        expect.objectContaining({ serialNumber: "SN42" })
      );
    });
  });

  it("blocks Next on the specs step when a spec is out of range", async () => {
    renderWizard();
    fillStep1();
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
    await screen.findByText(/Tractor/i);
    fireEvent.click(screen.getByText(/Tractor/i));
    fireEvent.click(screen.getByText(/John Deere/i));
    fireEvent.click(screen.getByText(/6155R/i));
    fireEvent.change(screen.getByLabelText("Front tyre (%)"), {
      target: { value: "150" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
    expect(
      await screen.findByText("Front tyre must be between 0 and 100%")
    ).toBeInTheDocument();
  });

  it("submits an existing draft (edit mode) successfully", async () => {
    // Manually set draft with lotId in localStorage
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({ lotId: "a1", title: "Existing" })
    );

    renderWizard();
    await fillAllSteps();

    mockSaveDraft.mockResolvedValue("a1");
    mockSubmitForReview.mockResolvedValue({ success: true });

    fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));

    await waitFor(() => {
      expect(mockSaveDraft).toHaveBeenCalled();
      expect(mockSubmitForReview).toHaveBeenCalledWith({ lotId: "a1" });
      expect(screen.getByText(/Submission Received/i)).toBeInTheDocument();
    });
  });

  it("handles submission failure", async () => {
    const { unmount } = renderWizard();
    await fillAllSteps();

    mockCreateAuction.mockRejectedValueOnce(new Error("Submit Error"));
    fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Submit Error");
    });

    unmount();
  });

  it("shows info toast if session is pending during submit", async () => {
    (useAuthRedirect as Mock).mockReturnValue({
      ensureAuthenticated: mockEnsureAuthenticated,
      isPending: true,
    });

    // Set step 6 in localStorage
    localStorage.setItem("agribid_listing_step", "5");
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({
        title: "Tractor",
        categoryId: "cat1",
        make: "John Deere",
        model: "6155R",
        year: 2024,
        operatingHours: 100,
        location: "Pretoria",
        description: "Desc",
        conditionChecklist: {
          engine: true,
          hydraulics: true,
          tires: true,
          serviceHistory: true,
        },
        images: { front: "img.jpg" },
        startingPrice: 1000,
        reservePrice: 2000,
        durationDays: 7,
      })
    );

    renderWizard();

    // We are on step 6
    await screen.findByRole("heading", { name: /Review & Submit/i });

    fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));
    expect(toast.info).toHaveBeenCalledWith("Checking your session...");
  });

  it("stops submission if authentication check fails", async () => {
    mockEnsureAuthenticated.mockReturnValue(false);

    // Set step 6 in localStorage
    localStorage.setItem("agribid_listing_step", "5");
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({ title: "T" })
    );

    renderWizard();
    await screen.findByRole("heading", { name: /Review & Submit/i });

    fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));
    expect(mockCreateAuction).not.toHaveBeenCalled();
  });

  it("initializes with saved step from localStorage", () => {
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({ title: "Saved" })
    );
    localStorage.setItem("agribid_listing_step", "2");

    renderWizard();

    expect(screen.getByText(/Condition Checklist/i)).toBeInTheDocument();
  });

  it("prevents double submission while submitting", async () => {
    // Manually set a valid full draft in localStorage and start at last step
    const fullDraft = {
      title: "Tractor",
      categoryId: "cat1",
      make: "John Deere",
      model: "6155R",
      year: 2024,
      operatingHours: 100,
      location: "Pretoria",
      province: "gauteng",
      description: "Desc",
      conditionChecklist: {
        engine: true,
        hydraulics: true,
        tires: true,
        serviceHistory: true,
      },
      images: { front: "img.jpg" },
      startingPrice: 1000,
      reservePrice: 2000,
      durationDays: 7,
    };
    localStorage.setItem("agribid_listing_draft", JSON.stringify(fullDraft));
    localStorage.setItem("agribid_listing_step", "5");

    renderWizard();
    await screen.findByRole("heading", { name: /Review & Submit/i });

    mockCreateAuction.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({ success: true });
          }, 100);
        })
    );

    const submitBtn = screen.getByRole("button", { name: /Submit Listing/i });

    // First click
    fireEvent.click(submitBtn);
    // Second click immediately after
    fireEvent.click(submitBtn);

    // Verify it was called exactly once despite two clicks
    expect(mockCreateAuction).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByText(/Submission Received/i)).toBeInTheDocument();
    });
  });

  it("handles validation error during submit and jumps to that step", async () => {
    // Set step 6 but with empty title (invalid step 1)
    localStorage.setItem("agribid_listing_step", "5");
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({
        categoryId: "cat1",
        title: "", // Missing!
        location: "Loc",
        year: 2024,
        operatingHours: 10,
        make: "JD",
        model: "M",
        conditionChecklist: {
          engine: true,
          hydraulics: true,
          tires: true,
          serviceHistory: true,
        },
        images: { front: "i.jpg" },
        startingPrice: 100,
        reservePrice: 200,
        durationDays: 7,
      })
    );

    renderWizard();
    await screen.findByRole("heading", { name: /Review & Submit/i });

    const submitBtn = screen.getByRole("button", { name: /Submit Listing/i });
    fireEvent.click(submitBtn);

    // Should jump to General Information step (Step 1)
    await waitFor(() => {
      // Step indicator should show Step 1
      expect(screen.getByText(/Step 1 of 6/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Listing Title/i)).toBeInTheDocument();
      expect(toast.error).toHaveBeenCalledWith("Title is required");
    });
  });

  it("saves lotId to form data after first server-side draft save", async () => {
    renderWizard();
    fillStep1();
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
    await screen.findByText(/Technical Specifications/i);

    // Select category, manufacturer, and model to ensure valid step 2
    fireEvent.click(screen.getByText(/Tractor/i));
    fireEvent.click(screen.getByText(/John Deere/i));
    fireEvent.click(screen.getByText(/6155R/i));

    // Fill pricing to ensure overall form progress if needed,
    // though Save Draft should work now.
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({
        ...JSON.parse(localStorage.getItem("agribid_listing_draft") ?? "{}"),
        startingPrice: 1000,
        reservePrice: 2000,
      })
    );

    mockSaveDraft.mockResolvedValue("new-id-123");

    // Click Save Draft button
    const saveBtn = screen.getByRole("button", { name: /Save Draft/i });

    await waitFor(() => {
      expect(saveBtn).not.toBeDisabled();
    });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockSaveDraft).toHaveBeenCalled();
      const saved = JSON.parse(
        localStorage.getItem("agribid_listing_draft") ?? "{}"
      ) as { lotId?: string };
      expect(saved.lotId).toBe("new-id-123");
    });
  });

  it("prevents double save draft while saving", async () => {
    renderWizard();
    fillStep1();

    // Move to step 2 and select category to set categoryId
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
    await screen.findByText(/Tractor/i);
    fireEvent.click(screen.getByText(/Tractor/i));

    mockSaveDraft.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            resolve("id1");
          }, 100)
        )
    );

    const saveBtn = screen.getByRole("button", { name: /Save Draft/i });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);

    expect(mockSaveDraft).toHaveBeenCalledTimes(1);
  });

  it("shows technical specs empty state when no category selected", async () => {
    renderWizard();
    fillStep1();
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));

    await screen.findByText(/Technical Specifications/i);
    expect(
      screen.getByText(/Select a category to view available equipment catalog/i)
    ).toBeInTheDocument();
  });

  it("prevents handleSaveDraft when isSubmitting is true", async () => {
    // We can simulate isSubmitting by making createLot a long-running promise
    renderWizard();
    await fillAllSteps();

    mockCreateAuction.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            resolve({ success: true });
          }, 500)
        )
    );

    const submitBtn = screen.getByRole("button", { name: /Submit Listing/i });
    fireEvent.click(submitBtn);

    // Now isSubmitting should be true. Try to click Save Draft.
    const saveBtn = screen.getByRole("button", { name: /Save Draft/i });
    fireEvent.click(saveBtn);

    // SaveDraft should NOT have been called
    expect(mockSaveDraft).not.toHaveBeenCalled();
  });

  it("handles handleSaveDraft when authentication check fails", async () => {
    mockEnsureAuthenticated.mockReturnValue(false);
    renderWizard();
    fillStep1();

    // Move to step 2 and select category to enable server-side save
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
    await screen.findByText(/Tractor/i);
    fireEvent.click(screen.getByText(/Tractor/i));

    const saveBtn = screen.getByRole("button", { name: /Save Draft/i });
    fireEvent.click(saveBtn);

    expect(mockSaveDraft).not.toHaveBeenCalled();
  });

  it("normalizes draft with missing conditionChecklist", () => {
    // This tests the branch in validateAndNormalizeDraft: ...(data.conditionChecklist || {})
    localStorage.setItem(
      "agribid_listing_draft",
      JSON.stringify({
        title: "Test",
        conditionChecklist: undefined,
      })
    );

    renderWizard();
    // If it didn't crash, the branch was hit and fallback used
    expect(screen.getByLabelText(/Listing Title/i)).toHaveValue("Test");
  });

  it("handles invalid step in localStorage", () => {
    localStorage.setItem("agribid_listing_step", "invalid");
    renderWizard();
    // Should fallback to step 0
    expect(screen.getByText(/Step 1 of 6/i)).toBeInTheDocument();
  });

  it("handles non-Error objects in localStorage parsing catch", () => {
    localStorage.setItem("agribid_listing_draft", "invalid-json");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {
      // intentional no-op: suppress expected draft parse failure logging
    });

    // Mock JSON.parse to throw a non-Error string
    const originalParse = JSON.parse;
    JSON.parse = vi.fn().mockImplementation(() => {
      throw "Not an error object" as unknown as Error;
    });

    try {
      renderWizard();
      expect(spy).toHaveBeenCalledWith(
        expect.stringContaining("Failed to parse saved draft"),
        expect.any(Error)
      );
    } finally {
      JSON.parse = originalParse;
      spy.mockRestore();
    }
  });

  it("handles save draft when localStorage is empty during id update", async () => {
    renderWizard();
    fillStep1();
    fireEvent.click(screen.getByRole("button", { name: /Next Step/i }));
    await screen.findByText(/Tractor/i);
    fireEvent.click(screen.getByText(/Tractor/i));

    mockSaveDraft.mockResolvedValue("new-id-999");

    // Clear localStorage JUST before the update happens in handleSaveDraft
    // This is a bit tricky to time, but we can mock localStorage.getItem
    const originalGetItem = localStorage.getItem;
    let cleared = false;
    localStorage.getItem = vi.fn().mockImplementation((key) => {
      if (key === "agribid_listing_draft" && cleared) return null;
      return originalGetItem.call(localStorage, key);
    });

    const saveBtn = screen.getByRole("button", { name: /Save Draft/i });
    fireEvent.click(saveBtn);
    cleared = true;

    await waitFor(() => {
      expect(mockSaveDraft).toHaveBeenCalled();
      const saved = JSON.parse(
        originalGetItem.call(localStorage, "agribid_listing_draft") ?? "{}"
      ) as { lotId?: string };
      expect(saved.lotId).toBe("new-id-999");
    });
    localStorage.getItem = originalGetItem;
  });

  describe("a lot opened from My listings", () => {
    /** The wizard state My listings stores: no photos (they load). */
    const resumedDraft = {
      lotId: "lot-r",
      title: "Tractor",
      categoryId: "cat1",
      make: "John Deere",
      model: "6155R",
      year: 2024,
      operatingHours: 100,
      location: "Pretoria",
      province: "gauteng",
      description: "Desc",
      conditionChecklist: {
        engine: true,
        hydraulics: true,
        tires: true,
        serviceHistory: true,
      },
      images: { additional: [] },
      startingPrice: 1000,
      reservePrice: 2000,
      durationDays: 7,
    };

    const openLot = (step = 0) => {
      mockSearchParams.set("edit", "lot-r");
      localStorage.setItem(
        "agribid_listing_draft",
        JSON.stringify(resumedDraft)
      );
      localStorage.setItem("agribid_listing_step", String(step));
      return renderWizard();
    };

    it("keeps the lot's photos while they are still loading", async () => {
      mockSaveDraft.mockResolvedValue("lot-r");
      openLot();
      fireEvent.click(screen.getByRole("button", { name: /^Save/i }));

      await waitFor(() => {
        expect(mockSaveDraft).toHaveBeenCalled();
      });
      const [args] = mockSaveDraft.mock.calls[0] as [Record<string, unknown>];
      expect(args.lotId).toBe("lot-r");
      expect(args).not.toHaveProperty("images");
      expect(args).not.toHaveProperty("imageAngles");
    });

    it("loads the lot's own photo refs and saves those, never URLs", async () => {
      draftState.value = {
        images: { front: "kg-front", additional: ["kg-extra"] },
        imageAngles: { "kg-front": "front" },
        photos: [
          {
            ref: "kg-front",
            url: "https://cdn.test/front.jpg",
            angle: "front",
          },
          { ref: "kg-extra", url: "https://cdn.test/extra.jpg", angle: null },
        ],
      };
      mockSaveDraft.mockResolvedValue("lot-r");
      openLot(5);

      expect(
        await screen.findByRole("img", { name: /Front 45/i })
      ).toHaveAttribute("src", "https://cdn.test/front.jpg");

      fireEvent.click(screen.getByRole("button", { name: /^Save/i }));
      await waitFor(() => {
        expect(mockSaveDraft).toHaveBeenCalledWith(
          expect.objectContaining({
            lotId: "lot-r",
            images: expect.objectContaining({
              front: "kg-front",
              additional: ["kg-extra"],
            }) as unknown,
            imageAngles: { "kg-front": "front" },
          })
        );
      });
    });
  });

  describe("a refused submit", () => {
    const readyDraft = {
      title: "Tractor",
      categoryId: "cat1",
      make: "John Deere",
      model: "6155R",
      year: 2024,
      operatingHours: 100,
      location: "Pretoria",
      province: "gauteng",
      description: "Desc",
      conditionChecklist: {
        engine: true,
        hydraulics: true,
        tires: true,
        serviceHistory: true,
      },
      images: { front: "img.jpg" },
      startingPrice: 1000,
      reservePrice: 2000,
      durationDays: 7,
    };

    const submitReady = async () => {
      localStorage.setItem("agribid_listing_draft", JSON.stringify(readyDraft));
      localStorage.setItem("agribid_listing_step", "5");
      renderWizard();
      await screen.findByRole("heading", { name: /Review & Submit/i });
      fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));
    };

    it("opens the step to fix and shows the server's message", async () => {
      mockCreateAuction.mockRejectedValue(
        new ConvexError("Add the missing photos: Tyres.")
      );
      await submitReady();

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Add the missing photos: Tyres.",
          undefined
        );
      });
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByRole("heading", { name: /Media Gallery/i })
      ).toBeInTheDocument();
    });

    it("points seller-details refusals to Account", async () => {
      mockCreateAuction.mockRejectedValue(
        new ConvexError({
          code: "SELLER_DETAILS_REQUIRED",
          message: "Verify your ID before you send a lot.",
          missing: ["idVerified"],
        })
      );
      await submitReady();

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Verify your ID before you send a lot.",
          expect.objectContaining({
            action: expect.objectContaining({
              label: "Open Account",
            }) as unknown,
          })
        );
      });
      const options = (toast.error as Mock).mock.calls[0][1] as {
        action: { onClick: () => void };
      };
      expect(() => {
        options.action.onClick();
      }).not.toThrow();
    });
  });

  it("uses editingLotId from search params for submission", async () => {
    // Mock search params with 'edit'
    mockSearchParams.set("edit", "a-edit-123");

    renderWizard();
    await fillAllSteps();

    mockSaveDraft.mockResolvedValue("a-edit-123");
    mockSubmitForReview.mockResolvedValue({ success: true });

    fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));

    await waitFor(() => {
      expect(mockSaveDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          lotId: "a-edit-123",
        })
      );
      expect(mockSubmitForReview).toHaveBeenCalledWith({
        lotId: "a-edit-123",
      });
    });
  });

  it("handles submission failure with non-Error object", async () => {
    renderWizard();
    await fillAllSteps();

    mockCreateAuction.mockRejectedValueOnce("String error");
    fireEvent.click(screen.getByRole("button", { name: /Submit Listing/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Submission failed");
    });
  });
});

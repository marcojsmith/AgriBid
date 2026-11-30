import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Id } from "convex/_generated/dataModel";

import type { AuctionImages } from "@/lib/auction-utils";

import { ModerationCard } from "./ModerationCard";

vi.mock("@/lib/auction-utils", () => ({
  normalizeAuctionImages: vi.fn(
    (images: AuctionImages | string[] | string | undefined) => {
      if (!images) return {};
      if (typeof images === "string") return { front: images };
      if (Array.isArray(images) && images.length > 0)
        return { front: images[0] };
      if (typeof images === "object" && "front" in images) return images;
      return {};
    }
  ),
}));

vi.mock("@/lib/currency", () => ({
  formatCurrency: vi.fn((amount: number) => `R ${amount.toFixed(2)}`),
}));

describe("ModerationCard", () => {
  const mockAuction = {
    _id: "lot-1" as Id<"lots">,
    _creationTime: 1704067200000,
    title: "John Deere 8R",
    description: undefined,
    make: "John Deere",
    model: "8R 410",
    year: 2022,
    operatingHours: 1500,
    location: "Gauteng",
    categoryId: "cat-1" as Id<"equipmentCategories">,
    reservePrice: 140000,
    reserveState: "applies" as const,
    isSeller: false,
    isWinner: false,
    startingPrice: 150000,
    currentPrice: 150000,
    minIncrement: 500,
    durationDays: undefined,
    considerationDeadline: undefined,
    sellerId: "seller-1",
    status: "pending_review" as const,
    auctionId: undefined,
    auctionStartTime: undefined,
    auctionEndTime: undefined,
    auctionStatus: undefined,
    extendedEndTime: undefined,
    winnerId: undefined,
    conditionReportUrl: undefined,
    isExtended: undefined,
    seedId: undefined,
    lotNumber: undefined,
    province: undefined,
    images: {
      front: "https://example.com/image.jpg",
      engine: undefined,
      cabin: undefined,
      rear: undefined,
      additional: [],
    },
    categoryName: "Tractors",
    updatedAt: Date.now(),
    photoCount: 1,
    canResubmit: false,
    conditionChecklist: {
      engine: true,
      hydraulics: true,
      tires: false,
      serviceHistory: false,
    },
  };

  const defaultProps = {
    auction: mockAuction,
    onApprove: vi.fn(),
    onReject: vi.fn(),
    onView: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders auction title", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getByText("John Deere 8R")).toBeInTheDocument();
  });

  it("renders auction year", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getByText("2022")).toBeInTheDocument();
  });

  it("renders auction make", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getByText("John Deere")).toBeInTheDocument();
  });

  it("renders auction location", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getByText("Gauteng")).toBeInTheDocument();
  });

  it("renders starting price", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getByText(/R\s*150\s*000/)).toBeInTheDocument();
  });

  it("renders category badge", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getByText("Tractors")).toBeInTheDocument();
  });

  it("renders Approve button and calls onApprove", () => {
    render(<ModerationCard {...defaultProps} />);
    const approveBtn = screen.getByRole("button", { name: /approve/i });
    expect(approveBtn).toBeInTheDocument();
    fireEvent.click(approveBtn);
    expect(defaultProps.onApprove).toHaveBeenCalledTimes(1);
  });

  it("renders Reject button and calls onReject", () => {
    render(<ModerationCard {...defaultProps} />);
    const rejectBtn = screen.getByRole("button", { name: /reject/i });
    expect(rejectBtn).toBeInTheDocument();
    fireEvent.click(rejectBtn);
    expect(defaultProps.onReject).toHaveBeenCalledTimes(1);
  });

  it("renders Details button and calls onView", () => {
    render(<ModerationCard {...defaultProps} />);
    const viewBtn = screen.getByRole("button", { name: /details/i });
    expect(viewBtn).toBeInTheDocument();
    fireEvent.click(viewBtn);
    expect(defaultProps.onView).toHaveBeenCalledTimes(1);
  });

  it("renders condition items", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getByText("Engine")).toBeInTheDocument();
    expect(screen.getByText("Hydraulics")).toBeInTheDocument();
    expect(screen.getByText("Tires")).toBeInTheDocument();
    expect(screen.getByText("History")).toBeInTheDocument();
  });

  it("renders Pass for true condition values", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getAllByText("Pass")).toHaveLength(2);
  });

  it("renders Fail for false condition values", () => {
    render(<ModerationCard {...defaultProps} />);
    expect(screen.getAllByText("Fail")).toHaveLength(2);
  });

  it("renders N/A for conditionChecklist undefined", () => {
    const auctionWithoutCondition = {
      ...mockAuction,
      conditionChecklist: undefined,
    };
    render(
      <ModerationCard
        auction={auctionWithoutCondition}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        onView={vi.fn()}
      />
    );
    // Without conditionChecklist, all conditions show N/A
    expect(screen.getAllByText("N/A")).toHaveLength(4);
  });

  it("renders with no images", () => {
    const noImageAuction = {
      ...mockAuction,
      images: {
        front: undefined,
        engine: undefined,
        cabin: undefined,
        rear: undefined,
        additional: [],
      },
    };
    render(
      <ModerationCard
        auction={noImageAuction}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        onView={vi.fn()}
      />
    );
    expect(screen.getByText("John Deere 8R")).toBeInTheDocument();
  });

  it("renders with unknown category", () => {
    const noCategoryAuction = { ...mockAuction, categoryName: "" };
    render(
      <ModerationCard
        auction={noCategoryAuction}
        onApprove={vi.fn()}
        onReject={vi.fn()}
        onView={vi.fn()}
      />
    );
    expect(screen.getByText("Unknown")).toBeInTheDocument();
  });
});

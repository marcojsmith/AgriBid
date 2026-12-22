import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, type Mock } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { useQuery } from "convex/react";

import { expectNoA11yViolations } from "@/test/axe";

import FAQ from "./FAQ";

vi.mock("@/pages/help/HelpContact", () => ({ HelpContact: () => null }));
vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
  useConvexAuth: () => ({ isAuthenticated: false }),
}));

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    faq: { getPublishedFaqs: "faq:getPublishedFaqs" },
    admin: {
      platformSettings: { getPlatformSettings: "settings" },
      getVatRate: "vat",
    },
  },
}));

vi.mock("convex/_generated/api", () => ({
  api: mockApi,
}));

const renderFAQ = (hash = "") => (
  window.history.replaceState(null, "", `/faq${hash}`),
  render(
    <BrowserRouter>
      <FAQ />
    </BrowserRouter>
  )
);

describe("FAQ Page", () => {
  it("has no accessibility violations", async () => {
    (useQuery as Mock).mockReturnValue([
      {
        _id: "1",
        topic: "buying",
        question: "How do I bid?",
        answer: "Click the bid button.",
      },
    ]);
    renderFAQ();
    fireEvent.click(screen.getByText("How do I bid?"));
    await expectNoA11yViolations({ page: true });
  });

  it("shows loading spinner while data is loading", () => {
    (useQuery as Mock).mockReturnValue(undefined);
    renderFAQ();
    expect(screen.getByRole("status").parentElement).toHaveClass("min-h-dvh");
  });

  it("shows empty state when no published FAQs", () => {
    (useQuery as Mock).mockReturnValue([]);
    renderFAQ();
    expect(screen.getByText(/no faq items published yet/i)).toBeInTheDocument();
  });

  it("renders FAQ items when loaded", () => {
    (useQuery as Mock).mockReturnValue([
      {
        _id: "1",
        topic: "buying",
        question: "How do I bid?",
        answer: "Click the bid button.",
      },
      {
        _id: "2",
        topic: "account",
        question: "What is KYC?",
        answer: "Know Your Customer verification.",
      },
    ]);
    renderFAQ();
    expect(screen.getByText("How do I bid?")).toBeInTheDocument();
    expect(screen.getByText("What is KYC?")).toBeInTheDocument();
  });

  it("renders the page heading", () => {
    (useQuery as Mock).mockReturnValue([]);
    renderFAQ();
    expect(
      screen.getByRole("heading", { level: 1, name: "Help" })
    ).toBeInTheDocument();
  });

  it("searches answers as well as questions", () => {
    (useQuery as Mock).mockReturnValue([
      {
        _id: "a",
        slug: "collection",
        topic: "payment",
        question: "Can I collect?",
        answer: "After confirmed payment.",
      },
      {
        _id: "b",
        topic: "selling",
        question: "When can I sell?",
        answer: "Submit a listing.",
      },
    ]);
    renderFAQ();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "confirmed" },
    });
    expect(screen.getByText("Can I collect?")).toBeInTheDocument();
    expect(screen.queryByText("When can I sell?")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "tyres" },
    });
    expect(screen.getByText("No answers found")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("When can I sell?")).toBeInTheDocument();
  });

  it("opens the fee anchor and calculates the total from the current settings", () => {
    (useQuery as Mock).mockImplementation((ref: string) => {
      if (ref === "settings") return { buyerPremiumPct: 12 };
      if (ref === "vat") return { vatRatePct: 15 };
      return [
        {
          _id: "fees",
          slug: "buyer-fees",
          topic: "buying",
          question: "What will I pay?",
          answer: "Fees",
        },
      ];
    });
    renderFAQ("#buyer-fees");
    expect(document.getElementById("buyer-fees")).toHaveAttribute("open");
    expect(screen.getByText("R 455 200")).toBeVisible();
    expect(screen.getByText("Fees")).toBeVisible();
  });

  it("renders all published FAQ questions", () => {
    const faqs = Array.from({ length: 3 }, (_, i) => ({
      _id: String(i),
      topic: "buying",
      question: `Question ${String(i + 1)}`,
      answer: `Answer ${String(i + 1)}`,
    }));
    (useQuery as Mock).mockReturnValue(faqs);
    renderFAQ();
    faqs.forEach((faq) => {
      expect(screen.getByText(faq.question)).toBeInTheDocument();
    });
  });
});

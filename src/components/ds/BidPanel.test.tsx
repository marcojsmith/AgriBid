import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { BidPanel } from "./BidPanel";

type Props = Parameters<typeof BidPanel>[0];

const NOW = Date.now();
const REGISTRATION = "/register?callbackUrl=%2Fauction%2Fl1";
const STATUS = "/register/status?callbackUrl=%2Fauction%2Fl1";

const base: Props = {
  viewer: "registered",
  price: 400_000,
  bidCount: 0,
  watchers: 8,
  closesAt: NOW + 51 * 3_600_000,
  extended: false,
  reserve: "applies",
  cost: {
    bid: 400_000,
    premiumPct: 12,
    vatRatePct: 15,
    onFeesClick: vi.fn(),
  },
  deposit: { amount: 5000, refundDays: 3 },
  minimum: 400_000,
  quickAmounts: [400_000, 403_500, 407_000],
  amount: 400_000,
  onAmountChange: vi.fn(),
  onBid: vi.fn(),
  registerHref: "/login?callbackUrl=%2Fauction%2Fl1",
  registrationHref: REGISTRATION,
  registrationStatusHref: STATUS,
  eligibility: { kind: "ok" },
};

const SPACES = /[\u202f\u00a0]/g;
const text = (node: HTMLElement) => node.textContent.replace(SPACES, " ");

function renderPanel(over: Partial<Props> = {}) {
  const props = { ...base, onBid: vi.fn(), onAmountChange: vi.fn(), ...over };
  render(
    <MemoryRouter>
      <BidPanel {...props} />
    </MemoryRouter>
  );
  return props;
}

describe("BidPanel", () => {
  it("guest: opening bid, worked total, Register to bid and the deposit lines", () => {
    renderPanel({ viewer: "guest" });
    const panel = screen.getByRole("region", { name: "Bidding" });
    expect(text(panel)).toContain("Opening bid");
    expect(text(panel)).toContain("R 400 000");
    expect(text(panel)).toContain("No bids yet");
    expect(
      screen.getByText(
        /Reserve applies\. The reserve is the seller's minimum for an automatic sale/
      )
    ).toBeVisible();
    expect(text(panel)).toContain("8 watching");
    expect(text(panel)).toContain("Bid R 400 000 → pay R 455 200");
    expect(text(panel)).toContain(
      "A bid in the last 2 minutes restarts a 2-minute countdown"
    );
    expect(
      screen.getByRole("link", { name: "Register to bid" })
    ).toHaveAttribute("href", "/login?callbackUrl=%2Fauction%2Fl1");
    expect(text(panel)).toContain("R 5 000 deposit");
    expect(screen.queryByLabelText("Your bid")).toBeNull();
  });

  it("guest without a deposit setting shows no deposit lines", () => {
    renderPanel({ viewer: "guest", deposit: undefined });
    expect(text(screen.getByRole("region"))).not.toContain("deposit");
  });

  it("registered: prefilled field, three quick amounts and Bid R x", () => {
    const props = renderPanel();
    expect(screen.getByLabelText("Your bid")).toHaveValue("R 400 000");
    const quick = screen.getByRole("group", { name: "Quick bid amounts" });
    expect(
      Array.from(quick.querySelectorAll("button")).map((b) => text(b))
    ).toEqual(["R 400 000", "R 403 500", "R 407 000"]);
    fireEvent.click(screen.getByRole("button", { name: /^Bid R\s400/ }));
    expect(props.onBid).toHaveBeenCalledOnce();
  });

  it("quick amounts and typing change the amount", () => {
    const props = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /R\s403/ }));
    expect(props.onAmountChange).toHaveBeenCalledWith(403_500);
    fireEvent.change(screen.getByLabelText("Your bid"), {
      target: { value: "R 4a12 000" },
    });
    expect(props.onAmountChange).toHaveBeenLastCalledWith(412_000);
    fireEvent.change(screen.getByLabelText("Your bid"), {
      target: { value: "" },
    });
    expect(props.onAmountChange).toHaveBeenLastCalledWith(0);
  });

  it("disables the bid below the minimum and says what the minimum is", () => {
    renderPanel({ amount: 100_000 });
    expect(screen.getByRole("alert")).toHaveTextContent(/The minimum bid is R/);
    expect(screen.getByRole("button", { name: /^Bid R\s100/ })).toBeDisabled();
  });

  it("has no maximum (proxy) bid field and no increment table", () => {
    renderPanel();
    expect(screen.queryByText(/maximum/i)).toBeNull();
    expect(screen.queryByText(/auto-bid/i)).toBeNull();
    expect(screen.queryByText(/increment/i)).toBeNull();
  });

  it("leading: green banner, reserve explainer and an outline Raise my bid", () => {
    renderPanel({
      viewer: "leading",
      bidCount: 4,
      price: 410_500,
      reserve: "not-met",
    });
    expect(screen.getByRole("status")).toHaveTextContent("You're leading");
    expect(
      screen.getByText(/Reserve not met\. If bidding ends below it/)
    ).toBeInTheDocument();
    expect(text(screen.getByRole("region"))).toContain("Current bid");
    expect(text(screen.getByRole("region"))).toContain("4 bids");
    expect(screen.getByRole("button", { name: "Raise my bid" })).toBeEnabled();
  });

  it("outbid: warning banner with the reserve explainer", () => {
    renderPanel({ viewer: "outbid", bidCount: 5, reserve: "not-met" });
    expect(screen.getByRole("alert")).toHaveTextContent("You've been outbid");
    expect(screen.getByText(/Reserve not met/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Bid R/ })).toBeInTheDocument();
  });

  it("leading with the reserve met says so; with no reserve says nothing", () => {
    const { unmount } = render(
      <MemoryRouter>
        <BidPanel {...base} viewer="leading" bidCount={1} reserve="met" />
      </MemoryRouter>
    );
    expect(screen.getByText("Reserve met.")).toBeInTheDocument();
    unmount();
    renderPanel({ viewer: "outbid", bidCount: 1, reserve: "none" });
    expect(screen.queryByText(/Reserve/)).toBeNull();
  });

  it("explains a below-reserve bid to a registered viewer before they bid", () => {
    renderPanel({ reserve: "not-met", bidCount: 2 });
    const note = screen.getByText(
      /If bidding ends below it, the seller decides whether to accept the top bid/
    );
    expect(note.parentElement).toHaveTextContent("Current bid");
    expect(note).toHaveTextContent("Reserve not met");
  });

  it("extended: urgent banner, no soft-close rule line", () => {
    renderPanel({ extended: true, closesAt: NOW + 112_000, bidCount: 9 });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Extended: a late bid restarted the 2-minute countdown"
    );
    expect(text(screen.getByRole("region"))).not.toContain(
      "A bid in the last 2 minutes restarts"
    );
    expect(text(screen.getByRole("region"))).toMatch(/Closes in 1m \d+s/);
  });

  it.each([
    ["outbid", "You've been outbid"],
    ["leading", "You're leading"],
  ] as const)(
    "extended and %s: where the buyer stands comes first",
    (viewer, standing) => {
      renderPanel({
        viewer,
        extended: true,
        closesAt: NOW + 112_000,
        bidCount: 9,
      });
      const banners = document.querySelectorAll('[data-slot="banner"]');
      expect(banners).toHaveLength(1);
      expect(banners[0]).toHaveTextContent(standing);
      const note = screen.getByText(
        "Extended: a late bid restarted the 2-minute countdown."
      );
      expect(
        banners[0].compareDocumentPosition(note) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(text(screen.getByRole("region"))).not.toContain(
        "A bid in the last 2 minutes restarts"
      );
    }
  );

  it("shows the alerts note only when one is given", () => {
    renderPanel({ viewer: "leading", alertsNote: "A quiet line." });
    expect(screen.getByText("A quiet line.")).toBeVisible();
  });

  it("incomplete: warns with the step and continues registration", () => {
    renderPanel({
      eligibility: { kind: "incomplete", step: 2, totalSteps: 4 },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Finish registration to bid. Step 2 of 4."
    );
    expect(
      screen.getByRole("link", { name: "Continue registration" })
    ).toHaveAttribute("href", REGISTRATION);
    expect(screen.queryByLabelText("Your bid")).toBeNull();
  });

  it("under review: an info banner and an outline link to the status page", () => {
    renderPanel({
      eligibility: { kind: "under_review", depositReceived: true },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Documents under review. You can bid once approved."
    );
    const link = screen.getByRole("link", { name: "See my registration" });
    expect(link).toHaveAttribute("href", STATUS);
    expect(link).toHaveClass("border");
    expect(screen.queryByLabelText("Your bid")).toBeNull();
  });

  it("needs replacing: warns and links to Replace document", () => {
    renderPanel({ eligibility: { kind: "needs_replacing", count: 1 } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "One document needs replacing."
    );
    expect(
      screen.getByRole("link", { name: "Replace document" })
    ).toHaveAttribute("href", STATUS);
  });

  it("refund requested: says to cancel the request and links to Manage deposit", () => {
    renderPanel({ eligibility: { kind: "refund_requested" } });
    expect(screen.getByRole("status")).toHaveTextContent(
      "You asked for your deposit back. Cancel the request to bid."
    );
    expect(
      screen.getByRole("link", { name: "Manage deposit" })
    ).toHaveAttribute("href", STATUS);
  });

  it("claimed deposit: says it is being checked, with nothing to pay", () => {
    renderPanel({
      eligibility: { kind: "deposit_due", amount: 5000, claimed: true },
    });
    expect(
      screen.getByText(/We're checking your deposit payment\./)
    ).toBeVisible();
    expect(screen.queryByText(/Pay your/)).toBeNull();
    expect(
      screen.getByRole("link", { name: "See my registration" })
    ).toHaveAttribute("href", STATUS);
  });

  it("deposit due: names the amount and links to Pay deposit", () => {
    renderPanel({ eligibility: { kind: "deposit_due", amount: 5000 } });
    expect(text(screen.getByRole("alert"))).toBe(
      "Pay your R 5 000 deposit to bid."
    );
    expect(screen.getByRole("link", { name: "Pay deposit" })).toHaveAttribute(
      "href",
      STATUS
    );
  });

  it("ok shows the bid controls and no registration prompt", () => {
    renderPanel({ eligibility: { kind: "ok" } });
    expect(screen.getByLabelText("Your bid")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /registration/i })).toBeNull();
  });

  it("loading: a skeleton, no bid controls and no prompt", () => {
    renderPanel({ eligibility: { kind: "loading" } });
    expect(screen.queryByLabelText("Your bid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("a guest still gets Register to bid whatever the eligibility", () => {
    renderPanel({
      viewer: "guest",
      eligibility: { kind: "incomplete", step: 1, totalSteps: 3 },
    });
    expect(screen.getByRole("link", { name: "Register to bid" })).toBeVisible();
    expect(screen.queryByText(/Finish registration to bid/)).toBeNull();
  });

  it("opens Fees & rules from the cost box", () => {
    const props = renderPanel({ viewer: "guest" });
    fireEvent.click(screen.getByRole("button", { name: "Fees & rules" }));
    expect(props.cost.onFeesClick).toHaveBeenCalledOnce();
  });
});

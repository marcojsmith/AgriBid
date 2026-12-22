import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { FeesRulesSheet } from "./FeesRulesSheet";

describe("FeesRulesSheet", () => {
  it("shows every rule from the settings", () => {
    render(
      <FeesRulesSheet
        open
        onOpenChange={() => undefined}
        premiumPct={12}
        deposit={{ enabled: true, amount: 5000, refundDays: 3 }}
      />
    );
    expect(screen.getByRole("dialog", { name: "Fees & rules" })).toBeVisible();
    expect(screen.getByText("12% of the bid")).toBeInTheDocument();
    expect(screen.getByText(/15% on the premium/)).toBeInTheDocument();
    expect(
      screen.getByText(/refunded within 3 working days if you don't buy/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /EFT within 2 business days\. Your deposit counts towards payment/
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "A bid in the last 2 minutes restarts a 2-minute countdown"
      )
    ).toBeInTheDocument();
  });

  it("leaves the deposit rows out when no deposit applies", () => {
    render(
      <FeesRulesSheet
        open
        onOpenChange={() => undefined}
        premiumPct={10.5}
        vatRatePct={16}
        deposit={{ enabled: false, amount: 5000, refundDays: 3 }}
      />
    );
    expect(screen.queryByText("Registration deposit")).toBeNull();
    expect(screen.queryByText(/deposit counts/)).toBeNull();
    expect(screen.getByText("10.5% of the bid")).toBeInTheDocument();
    expect(screen.getByText(/^16% on the premium/)).toBeInTheDocument();
  });

  it("renders nothing while closed", () => {
    render(
      <FeesRulesSheet
        open={false}
        onOpenChange={() => undefined}
        premiumPct={12}
      />
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("works one example through when given a bid, the same for every seller", () => {
    render(
      <FeesRulesSheet
        open
        onOpenChange={() => undefined}
        premiumPct={12}
        exampleBid={400_000}
      />
    );
    expect(screen.getByText("Example")).toBeInTheDocument();
    expect(
      screen.getByText(/^R 400.000 bid → pay R 455.200$/)
    ).toBeInTheDocument();
    expect(
      screen.getByText("15% on the premium only. No VAT is added to the bid")
    ).toBeInTheDocument();
    expect(screen.queryByText(/VAT-registered/)).not.toBeInTheDocument();
  });

  it("states and works the example through the admin VAT rate", () => {
    render(
      <FeesRulesSheet
        open
        onOpenChange={() => undefined}
        premiumPct={12}
        vatRatePct={17}
        exampleBid={400_000}
      />
    );
    expect(
      screen.getByText("17% on the premium only. No VAT is added to the bid")
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^R 400.000 bid → pay R 456.160$/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/^15% on the premium/)).toBeNull();
  });

  it("leaves the example out without a bid", () => {
    render(
      <FeesRulesSheet open onOpenChange={() => undefined} premiumPct={12} />
    );
    expect(screen.queryByText("Example")).not.toBeInTheDocument();
  });
});

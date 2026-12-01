import { render, screen } from "@testing-library/react";
import { CheckCircle2 } from "lucide-react";
import { describe, expect, it } from "vitest";

import { SoftPill, type PillTone } from "./SoftPill";

describe("SoftPill", () => {
  it("shows the icon and text in each tone's colours", () => {
    const tones: [PillTone, string][] = [
      ["ok", "bg-ok-soft"],
      ["warn", "bg-warn-soft"],
      ["urgent", "bg-urgent-soft"],
      ["sold", "bg-sold-soft"],
      ["passed", "bg-passed-soft"],
      ["outline", "ring-border"],
    ];
    for (const [tone, cls] of tones) {
      const { unmount } = render(
        <SoftPill tone={tone} icon={CheckCircle2}>
          Buyer paid
        </SoftPill>
      );
      const pill = screen.getByText("Buyer paid");
      expect(pill).toHaveClass(cls);
      expect(pill).toHaveAttribute("data-tone", tone);
      expect(pill.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
      unmount();
    }
  });

  it("passes extra attributes and classes through", () => {
    render(
      <SoftPill
        tone="ok"
        icon={CheckCircle2}
        data-slot="row-badge"
        className="mt-1"
      >
        Won
      </SoftPill>
    );
    const pill = screen.getByText("Won");
    expect(pill).toHaveAttribute("data-slot", "row-badge");
    expect(pill).toHaveClass("mt-1");
  });
});

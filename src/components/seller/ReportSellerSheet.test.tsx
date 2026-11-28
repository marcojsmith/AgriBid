import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ReportSellerSheet } from "./ReportSellerSheet";

/**
 * Renders the sheet open.
 *
 * @param over - Prop overrides
 * @param over.busy - True while sending
 * @returns The mocks
 */
function setup(over: { busy?: boolean } = {}) {
  const onSubmit = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <ReportSellerSheet
      open
      onOpenChange={onOpenChange}
      sellerName="Wolmaransstad Boerdery"
      busy={over.busy ?? false}
      onSubmit={onSubmit}
    />
  );
  return { onSubmit, onOpenChange };
}

describe("ReportSellerSheet", () => {
  it("is a dialog that names the seller and promises anonymity", () => {
    setup();
    expect(
      screen.getByRole("dialog", { name: "Report this seller" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Wolmaransstad Boerdery. We don't tell the seller who reported."
      )
    ).toBeInTheDocument();
  });

  it("lists the four reasons as radios with the first chosen", () => {
    setup();
    const radios = screen.getAllByRole("radio");
    expect(
      radios.map((r) => r.getAttribute("aria-label") ?? r.id)
    ).toHaveLength(4);
    expect(
      screen.getByRole("radio", { name: "Misleading listing" })
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: "Suspected fraud" })
    ).not.toBeChecked();
    expect(
      screen.getByRole("radio", { name: "Offensive content" })
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Other" })).toBeInTheDocument();
  });

  it("sends the chosen reason without details when the box is empty", () => {
    const { onSubmit } = setup();
    fireEvent.click(screen.getByRole("radio", { name: "Suspected fraud" }));
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(onSubmit).toHaveBeenCalledWith("suspected_fraud", undefined);
  });

  it("sends trimmed details", () => {
    const { onSubmit } = setup();
    fireEvent.change(screen.getByLabelText("Tell us more (optional)"), {
      target: { value: "  Photos are of another machine  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(onSubmit).toHaveBeenCalledWith(
      "misleading_listing",
      "Photos are of another machine"
    );
  });

  it("caps the details at 1000 characters and counts them", () => {
    setup();
    const box = screen.getByLabelText("Tell us more (optional)");
    expect(box).toHaveAttribute("maxlength", "1000");
    expect(screen.getByText("0 / 1000")).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "abcde" } });
    expect(screen.getByText("5 / 1000")).toBeInTheDocument();
  });

  it("disables the button while sending", () => {
    setup({ busy: true });
    expect(screen.getByRole("button", { name: "Send report" })).toBeDisabled();
  });

  it("closes from the close button", () => {
    const { onOpenChange } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

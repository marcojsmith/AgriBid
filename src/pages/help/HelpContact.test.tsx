import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useBranding } from "@/hooks/useBranding";

import { HelpContact } from "./HelpContact";

vi.mock("@/hooks/useBranding", () => ({ useBranding: vi.fn() }));

const branding = (businessInfo: { telephone?: string; whatsapp?: string }) => {
  vi.mocked(useBranding).mockReturnValue({ businessInfo } as ReturnType<
    typeof useBranding
  >);
};

describe("HelpContact", () => {
  it("shows the phone number and WhatsApp button", () => {
    branding({ telephone: "012 345 6789", whatsapp: "+27 83 700 0000" });
    render(<HelpContact />);
    expect(screen.getByRole("link", { name: "012 345 6789" })).toHaveAttribute(
      "href",
      expect.stringContaining("tel:")
    );
    expect(screen.getByRole("link", { name: "WhatsApp us" })).toHaveAttribute(
      "href",
      "https://wa.me/27837000000"
    );
  });

  it("shows only the one that is set", () => {
    branding({ whatsapp: "+27 83 700 0000" });
    render(<HelpContact />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("shows nothing when neither is set", () => {
    branding({ telephone: " " });
    const { container } = render(<HelpContact />);
    expect(container).toBeEmptyDOMElement();
  });

  it("holds the row's space, empty, before branding has loaded", () => {
    vi.mocked(useBranding).mockReturnValue({
      appName: "AgriBid",
      businessInfo: undefined,
    });
    const { container } = render(<HelpContact />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(container.firstChild).toHaveClass("mb-4", "h-11");
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  });
});

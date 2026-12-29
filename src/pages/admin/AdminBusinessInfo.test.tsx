import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { ReactNode } from "react";
import { useQuery, useMutation } from "convex/react";
import { toast } from "sonner";

import AdminBusinessInfo from "./AdminBusinessInfo";

interface BusinessInfo {
  businessName: string | null;
  businessDescription: string | null;
  streetAddress: string | null;
  addressLocality: string | null;
  addressCountry: string | null;
  postalCode: string | null;
  telephone: string | null;
  email: string | null;
  website: string | null;
  logoUrl: string | null;
  sameAs: string[] | null;
  registrationNo: string | null;
  vatNo: string | null;
  whatsapp: string | null;
  legalName?: string | null;
}

const blankBusinessInfo: BusinessInfo = {
  businessName: null,
  businessDescription: null,
  streetAddress: null,
  addressLocality: null,
  addressCountry: null,
  postalCode: null,
  telephone: null,
  email: null,
  website: null,
  logoUrl: null,
  sameAs: null,
  registrationNo: null,
  vatNo: null,
  whatsapp: null,
};

let mockBusinessInfo: BusinessInfo | undefined;
let mockInvoicing: unknown;
const mockUpdateBusinessInfo = vi.fn();
const mockUpdateNumbering = vi.fn();

const answer = (ref: unknown) =>
  ref === "admin.invoices:getInvoicingStatus"
    ? mockInvoicing
    : mockBusinessInfo;
const mutationFor = (ref: unknown) =>
  ref === "admin.invoices:updateNumbering"
    ? mockUpdateNumbering
    : mockUpdateBusinessInfo;

vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("convex/_generated/api", () => ({
  api: {
    admin: {
      getBusinessInfo: "admin:getBusinessInfo",
      updateBusinessInfo: "admin:updateBusinessInfo",
      invoices: {
        getInvoicingStatus: "admin.invoices:getInvoicingStatus",
        updateNumbering: "admin.invoices:updateNumbering",
      },
    },
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: ReactNode }) => (
    <div data-testid="admin-layout">{children}</div>
  ),
}));

describe("AdminBusinessInfo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBusinessInfo = undefined;
    mockInvoicing = undefined;
    (useQuery as Mock).mockImplementation(answer);
    (useMutation as Mock).mockImplementation(mutationFor);
  });

  it("renders loading state when business info is undefined", () => {
    render(<AdminBusinessInfo />);
    expect(screen.getByTestId("admin-layout")).toBeInTheDocument();
    expect(
      screen.queryByRole("status") ?? document.querySelector(".animate-spin")
    ).toBeInTheDocument();
  });

  it("renders all form fields when business info is loaded", () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    expect(screen.getByLabelText(/organization name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/description/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/street address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^town$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/country code/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/postal code/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/telephone/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/website/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/logo url/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/social media links/i)).toBeInTheDocument();
  });

  it("pre-populates fields from query result", () => {
    mockBusinessInfo = {
      businessName: "AgriBid",
      businessDescription: "South Africa's agricultural auction platform",
      streetAddress: "123 Harvest Road",
      addressLocality: "Agricultural Hub",
      addressCountry: "ZA",
      postalCode: "4500",
      telephone: "+27-11-555-0123",
      email: "info@agribid.co.za",
      website: "https://agribid.co.za",
      logoUrl: "https://agribid.co.za/logo.png",
      sameAs: ["https://facebook.com/agribid", "https://twitter.com/agribid"],
      registrationNo: "2019/123456/07",
      vatNo: "4123456789",
      whatsapp: "+27 82 555 0100",
    };
    render(<AdminBusinessInfo />);

    expect(screen.getByDisplayValue("AgriBid")).toBeInTheDocument();
    expect(
      screen.getByDisplayValue("South Africa's agricultural auction platform")
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue("123 Harvest Road")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Agricultural Hub")).toBeInTheDocument();
    expect(screen.getByDisplayValue("ZA")).toBeInTheDocument();
    expect(screen.getByDisplayValue("4500")).toBeInTheDocument();
    expect(screen.getByDisplayValue("+27-11-555-0123")).toBeInTheDocument();
    expect(screen.getByDisplayValue("info@agribid.co.za")).toBeInTheDocument();
    expect(
      screen.getByDisplayValue("https://agribid.co.za")
    ).toBeInTheDocument();
    expect(
      screen.getByDisplayValue("https://agribid.co.za/logo.png")
    ).toBeInTheDocument();
    const sameAsTextarea = screen.getByLabelText(/social media links/i);
    const value = (sameAsTextarea as HTMLTextAreaElement).value;
    expect(value).toMatch(/facebook\.com\/agribid/);
    expect(value).toMatch(/twitter\.com\/agribid/);
    expect(screen.getByLabelText(/company registration no/i)).toHaveValue(
      "2019/123456/07"
    );
    expect(screen.getByLabelText(/vat number/i)).toHaveValue("4123456789");
    expect(screen.getByLabelText(/whatsapp/i)).toHaveValue("+27 82 555 0100");
  });

  it("renders the company registration, VAT and WhatsApp fields", () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    expect(
      screen.getByLabelText(/company registration no/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/vat number/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/whatsapp/i)).toBeInTheDocument();
  });

  it("saves trimmed company details", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    mockUpdateBusinessInfo.mockResolvedValue(null);
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/company registration no/i), {
      target: { value: " 2019/123456/07 " },
    });
    fireEvent.change(screen.getByLabelText(/vat number/i), {
      target: { value: " 4123456789 " },
    });
    fireEvent.change(screen.getByLabelText(/whatsapp/i), {
      target: { value: " +27 82 555 0100 " },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(mockUpdateBusinessInfo).toHaveBeenCalledWith(
        expect.objectContaining({
          registrationNo: "2019/123456/07",
          vatNo: "4123456789",
          whatsapp: "+27 82 555 0100",
        })
      );
    });
  });

  it("shows error toast when WhatsApp is not a valid phone number", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/whatsapp/i), {
      target: { value: "abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "WhatsApp must be a valid phone number (7-20 characters)"
      );
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });
  });

  it("shows error toast when website is not a valid URL", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/website/i), {
      target: { value: "not-a-valid-url" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Website must be a valid URL");
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });
  });

  it("shows error toast when telephone format is invalid", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/telephone/i), {
      target: { value: "abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Telephone must be a valid phone number (7-20 characters)"
      );
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });
  });

  it("shows error toast when email format is invalid", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "not-an-email" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Email must be a valid email address"
      );
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });
  });

  it("shows error toast when sameAs contains invalid URL", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/social media links/i), {
      target: { value: "invalid-url\nhttps://valid.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Invalid URL in social links: invalid-url"
      );
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });
  });

  it("calls updateBusinessInfo with correct payload on save", async () => {
    mockBusinessInfo = {
      businessName: "Existing",
      businessDescription: null,
      streetAddress: null,
      addressLocality: null,
      addressCountry: null,
      postalCode: null,
      telephone: null,
      email: null,
      website: null,
      logoUrl: null,
      sameAs: null,
      registrationNo: null,
      vatNo: null,
      whatsapp: null,
    };
    mockUpdateBusinessInfo.mockResolvedValue(null);
    render(<AdminBusinessInfo />);

    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(mockUpdateBusinessInfo).toHaveBeenCalledWith({
        registrationNo: "",
        vatNo: "",
        whatsapp: "",
        businessName: "Existing",
        businessDescription: "",
        streetAddress: "",
        addressLocality: "",
        addressCountry: "",
        postalCode: "",
        telephone: "",
        email: "",
        website: "",
        logoUrl: "",
        sameAs: [],
        legalName: "",
      });
      expect(toast.success).toHaveBeenCalledWith("Business info saved");
    });
  });

  it("shows loading state while mutation is in flight", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };

    let resolveMutation: ((value: unknown) => void) | undefined;
    mockUpdateBusinessInfo.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveMutation = resolve;
        })
    );

    render(<AdminBusinessInfo />);

    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    expect(screen.getByRole("button", { name: /saving.../i })).toBeDisabled();

    if (!resolveMutation) {
      throw new Error("resolveMutation was not captured");
    }
    resolveMutation(null);

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /^save$/i })
      ).not.toBeDisabled();
    });
  });

  it("shows error toast when save fails", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    mockUpdateBusinessInfo.mockRejectedValue(new Error("Network error"));
    render(<AdminBusinessInfo />);

    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Network error");
    });
  });

  it("handles empty sameAs textarea correctly", async () => {
    mockBusinessInfo = {
      ...blankBusinessInfo,
      sameAs: ["https://facebook.com/agribid"],
    };
    mockUpdateBusinessInfo.mockResolvedValue(null);
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/social media links/i), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(mockUpdateBusinessInfo).toHaveBeenCalledWith(
        expect.objectContaining({
          sameAs: [],
        })
      );
    });
  });

  it("saves every edited field", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    mockUpdateBusinessInfo.mockResolvedValue(null);
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/organization name/i), {
      target: { value: "AgriBid" },
    });
    fireEvent.change(screen.getByLabelText(/description/i), {
      target: { value: "Auction platform" },
    });
    fireEvent.change(screen.getByLabelText(/street address/i), {
      target: { value: "123 Harvest Road" },
    });
    fireEvent.change(screen.getByLabelText(/^town$/i), {
      target: { value: "Agricultural Hub" },
    });
    fireEvent.change(screen.getByLabelText(/country code/i), {
      target: { value: "ZA" },
    });
    fireEvent.change(screen.getByLabelText(/postal code/i), {
      target: { value: "4500" },
    });
    fireEvent.change(screen.getByLabelText(/logo url/i), {
      target: { value: "https://agribid.co.za/logo.png" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(mockUpdateBusinessInfo).toHaveBeenCalledWith(
        expect.objectContaining({
          businessName: "AgriBid",
          businessDescription: "Auction platform",
          streetAddress: "123 Harvest Road",
          addressLocality: "Agricultural Hub",
          addressCountry: "ZA",
          postalCode: "4500",
          logoUrl: "https://agribid.co.za/logo.png",
        })
      );
    });
  });

  it("shows error toast when logo URL is not a valid URL", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/logo url/i), {
      target: { value: "not-a-url" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Logo URL must be a valid URL");
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });
  });

  it("rejects URLs that use a non-http protocol", async () => {
    mockBusinessInfo = { ...blankBusinessInfo };
    render(<AdminBusinessInfo />);

    fireEvent.change(screen.getByLabelText(/website/i), {
      target: { value: "ftp://agribid.co.za" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Website must be a valid URL");
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });
  });

  describe("tax invoices", () => {
    const off = {
      enabled: false,
      missing: ["vatNumber", "legalName"],
      invoiceNumbering: { prefix: "INV-", next: 1, locked: false },
      creditNoteNumbering: { prefix: "CN-", next: 1, locked: false },
    };
    const on = {
      enabled: true,
      missing: [],
      invoiceNumbering: { prefix: "INV-", next: 125, locked: true },
      creditNoteNumbering: { prefix: "CN-", next: 8, locked: true },
    };

    beforeEach(() => {
      mockBusinessInfo = { ...blankBusinessInfo };
      mockUpdateBusinessInfo.mockResolvedValue(null);
      mockUpdateNumbering.mockResolvedValue(null);
    });

    it("warns that none are issued and offers to start", () => {
      mockInvoicing = off;
      render(<AdminBusinessInfo />);

      expect(screen.getByRole("alert")).toHaveTextContent(
        "No tax invoices are being issued."
      );
      expect(
        screen.getByRole("button", { name: "Save and start issuing" })
      ).toBeEnabled();
      expect(screen.getByLabelText("Next invoice number")).toHaveValue(
        "000001"
      );
    });

    it("says they are issued and locks used numbering", async () => {
      mockInvoicing = on;
      render(<AdminBusinessInfo />);

      expect(screen.getByText("On: invoices are issued")).toBeInTheDocument();
      expect(screen.getByLabelText("Invoice prefix")).toBeDisabled();
      expect(screen.getByLabelText("Next credit note number")).toHaveValue(
        "000008"
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(toast.success).toHaveBeenCalled();
      });
      expect(mockUpdateNumbering).not.toHaveBeenCalled();
    });

    it("saves the legal name and only the changed numbering", async () => {
      mockInvoicing = off;
      render(<AdminBusinessInfo />);

      fireEvent.change(screen.getByLabelText("Registered legal name"), {
        target: { value: " AgriBid Demo (Pty) Ltd " },
      });
      fireEvent.change(screen.getByLabelText("Next invoice number"), {
        target: { value: "000100" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Save and start issuing" })
      );

      await waitFor(() => {
        expect(mockUpdateNumbering).toHaveBeenCalledWith({
          invoiceNext: 100,
        });
      });
      expect(mockUpdateBusinessInfo).toHaveBeenCalledWith(
        expect.objectContaining({ legalName: "AgriBid Demo (Pty) Ltd" })
      );
    });

    it("refuses a VAT number that isn't 10 digits starting 4", async () => {
      mockInvoicing = off;
      render(<AdminBusinessInfo />);

      fireEvent.change(screen.getByLabelText("VAT number"), {
        target: { value: "123" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Save and start issuing" })
      );

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "A VAT number is 10 digits and starts with 4."
        );
      });
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });

    it("reports a numbering the server refuses", async () => {
      mockInvoicing = off;
      mockUpdateNumbering.mockRejectedValue(new Error("Bad prefix"));
      render(<AdminBusinessInfo />);

      fireEvent.change(screen.getByLabelText("Invoice prefix"), {
        target: { value: "x" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Save and start issuing" })
      );

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("Bad prefix");
      });
      // Saving the details would switch invoicing on with the old numbering.
      expect(mockUpdateBusinessInfo).not.toHaveBeenCalled();
    });

    it("saves the numbering before the details that switch invoicing on", async () => {
      mockInvoicing = off;
      render(<AdminBusinessInfo />);

      fireEvent.change(screen.getByLabelText("Invoice prefix"), {
        target: { value: "AB-" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Save and start issuing" })
      );

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalled();
      });
      expect(mockUpdateNumbering.mock.invocationCallOrder[0]).toBeLessThan(
        mockUpdateBusinessInfo.mock.invocationCallOrder[0] ?? 0
      );
    });
  });
});

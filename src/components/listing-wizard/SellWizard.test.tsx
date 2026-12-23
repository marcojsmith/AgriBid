import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { api } from "convex/_generated/api";
import { ConvexError } from "convex/values";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  actionMock,
  mutationMock,
  resetConvexState,
  setQuery,
} from "@/pages/register/testing";
import type { SellDraft } from "@/lib/sellForm";

import {
  CATEGORIES,
  KNOWN_ADDRESSES,
  NEW_SELLER,
  READY_SELLER,
  SELL_SETTINGS,
  makeSellDraft,
} from "./fixtures";
import { SellWizard } from "./SellWizard";

const m = vi.hoisted(() => ({
  toast: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("@/lib/videoDuration", () => ({
  readVideoDuration: () => Promise.resolve(10),
}));
vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  return {
    useQuery: t.mockUseQuery,
    useMutation: t.mockUseMutation,
    useAction: t.mockUseAction,
  };
});
vi.mock("@/components/ds/showToast", () => ({ showToast: m.toast }));
vi.mock("@/lib/uploadWithProgress", () => ({ uploadWithProgress: m.upload }));
vi.mock("@/lib/image-resize", () => ({
  resizeImageFile: (file: File) => Promise.resolve(file),
  createPhotoSizes: () => Promise.resolve(null),
}));

const saveDraft = api.auctions.mutations.create.saveDraft;
const submit = api.lots.mutations.lifecycle.submitLotForReview;

/**
 * Shows where the router went, and the state it carried.
 *
 * @returns The location
 */
function Where() {
  const location = useLocation();
  return (
    <p>{`at ${location.pathname} ${JSON.stringify(location.state ?? null)}`}</p>
  );
}

/**
 * Shows the Sell URL, so tests can read the step parameter.
 *
 * @returns The search string
 */
function SellUrl() {
  const location = useLocation();
  return <p data-testid="url">{location.search}</p>;
}

/**
 * Renders the wizard.
 *
 * @param initial - The draft, or null for a new listing
 * @param url - The Sell URL
 * @returns The onCreated spy
 */
function renderWizard(initial: SellDraft | null, url = "/sell") {
  const onCreated = vi.fn();
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/sell"
          element={
            <>
              <SellWizard
                initial={initial}
                settings={SELL_SETTINGS}
                onCreated={onCreated}
              />
              <SellUrl />
            </>
          }
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
  return { onCreated };
}

beforeEach(() => {
  resetConvexState();
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => "blob:new");
  URL.revokeObjectURL = vi.fn();
  setQuery(api.sell.getMySellerReadiness, READY_SELLER);
  setQuery(api.sell.getMyCollectionAddresses, KNOWN_ADDRESSES);
  setQuery(api.auctions.getCategories, CATEGORIES);
  mutationMock(saveDraft).mockResolvedValue("lot_t6070");
  mutationMock(
    api.auctions.mutations.create.generateUploadUrl
  ).mockResolvedValue("https://up");
});

describe("SellWizard, photos", () => {
  it("starts on Photos with the count, the shot list and Next off", () => {
    renderWizard(null);
    expect(
      screen.getByRole("heading", { level: 1, name: "Photos" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Step 1 of 4, Photos" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /We add it to the next sale\. No listing fee\. You pay 8% \+ VAT/
      )
    ).toBeInTheDocument();
    expect(document.getElementById("photo-count")).toHaveTextContent(
      "0 of 8 photos · add 8 more to continue"
    );
    expect(screen.getByLabelText("Add Hour meter photo")).toBeInTheDocument();
    expect(screen.getByLabelText("Add Serial plate photo")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Add Cold-start video video")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Next: The machine" })
    ).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(screen.getByTestId("url")).toHaveTextContent("?step=1");
  });

  it("uploads a photo, saves the new draft once and reports the new lot", async () => {
    m.upload.mockResolvedValue("s_front");
    const { onCreated } = renderWizard(null);
    fireEvent.change(screen.getByLabelText("Add Front photo"), {
      target: { files: [new File(["x"], "f.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(
      () => {
        expect(mutationMock(saveDraft)).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 }
    );
    expect(actionMock(api.uploadChecks.checkUpload)).toHaveBeenCalledWith({
      storageId: "s_front",
      kind: "lot_photo",
    });
    expect(mutationMock(saveDraft).mock.calls[0]?.[0]).toMatchObject({
      images: { front: "s_front", additional: [] },
      imageAngles: { s_front: "front" },
    });
    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith("lot_t6070");
    });
    expect(await screen.findByText(/^Draft saved /)).toBeInTheDocument();
    expect(document.getElementById("photo-count")).toHaveTextContent(
      "1 of 8 photos · add 7 more to continue"
    );
  });

  it("shows a failed upload and the warning", async () => {
    m.upload.mockRejectedValue(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderWizard(null);
    fireEvent.change(screen.getByLabelText("Add Cab interior photo"), {
      target: { files: [new File(["x"], "c.jpg", { type: "image/jpeg" })] },
    });
    expect(
      await screen.findByText(
        "1 photo didn't upload. Check your signal and try again."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Not uploaded")).toBeInTheDocument();
    m.upload.mockResolvedValue("s_cab");
    fireEvent.click(
      screen.getByRole("button", { name: "Try again: Cab interior" })
    );
    await waitFor(() => {
      expect(screen.queryByText("Not uploaded")).toBeNull();
    });
    expect(document.getElementById("photo-count")).toHaveTextContent(
      "1 of 8 photos"
    );
  });

  it("uploads a cold-start video and retries it when it fails", async () => {
    m.upload.mockRejectedValueOnce(new Error("offline"));
    m.upload.mockResolvedValueOnce("s_video");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderWizard(null);
    fireEvent.change(screen.getByLabelText("Add Cold-start video video"), {
      target: { files: [new File(["x"], "v.mp4", { type: "video/mp4" })] },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Try again: Cold-start video" })
    );
    await waitFor(() => {
      expect(actionMock(api.uploadChecks.checkUpload)).toHaveBeenCalledWith({
        storageId: "s_video",
        kind: "cold_start_video",
      });
    });
  });

  it("goes on once all eight are in, and removes optional shots", async () => {
    renderWizard(
      makeSellDraft({
        coldStartVideo: "vid" as SellDraft["coldStartVideo"],
        photos: [
          ...makeSellDraft().photos,
          {
            ref: "photo_serial",
            url: null,
            angle: "serial_plate",
            uploaded: true,
          },
        ],
      }),
      "/sell?edit=lot_t6070&step=1"
    );
    expect(document.getElementById("photo-count")).toHaveTextContent(
      "8 of 8 photos"
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Serial plate photo" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Cold-start video video" })
    );
    expect(screen.getByLabelText("Add Serial plate photo")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next: The machine" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "The machine" })
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(mutationMock(saveDraft)).toHaveBeenCalledWith(
        expect.objectContaining({ lotId: "lot_t6070", coldStartVideo: null })
      );
    });
  });

  it("keeps photos of older drafts that have no shot, and can remove them", () => {
    renderWizard(
      makeSellDraft({
        photos: [
          { ref: "legacy", url: "https://old", angle: null, uploaded: true },
        ],
      }),
      "/sell?step=1"
    );
    expect(screen.getByText("Other photos")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Photo 1 photo" })
    );
    expect(screen.queryByText("Other photos")).toBeNull();
  });
});

describe("SellWizard, the machine", () => {
  it("shows every error with a count when Next is tapped too soon", () => {
    renderWizard(
      makeSellDraft({ make: "", year: 2036 }),
      "/sell?edit=lot_t6070&step=2"
    );
    expect(screen.queryByText(/Shown as/)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Next: Condition and price" })
    );
    expect(
      screen.getByText("2 things to fix before you continue.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter the make, for example John Deere.")
    ).toBeInTheDocument();
    expect(screen.getByText("Can't be in the future.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Make"), {
      target: { value: "New Holland" },
    });
    fireEvent.change(screen.getByLabelText("Year"), {
      target: { value: "2016" },
    });
    expect(screen.getByText("Shown as: New Holland T6070")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Next: Condition and price" })
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Condition and price" })
    ).toBeInTheDocument();
  });

  it("edits the machine fields and the optional details", () => {
    renderWizard(makeSellDraft(), "/sell?step=2");
    fireEvent.change(screen.getByLabelText("Type"), {
      target: { value: "cat_balers" },
    });
    fireEvent.change(screen.getByLabelText("Hours on the meter"), {
      target: { value: "12 345" },
    });
    expect(screen.getByLabelText("Hours on the meter")).toHaveValue("12 345");
    fireEvent.click(screen.getByRole("radio", { name: "Tracks" }));
    expect(screen.getByRole("radio", { name: "Tracks" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    fireEvent.change(screen.getByLabelText("Power optional"), {
      target: { value: "120kW" },
    });
    expect(screen.getByLabelText("Power optional")).toHaveValue("120");
    fireEvent.change(screen.getByLabelText("Transmission optional"), {
      target: { value: "CVT" },
    });
    fireEvent.change(screen.getByLabelText("Front tyres left optional"), {
      target: { value: "80" },
    });
    fireEvent.change(screen.getByLabelText("Rear tyres left optional"), {
      target: { value: "75" },
    });
    fireEvent.change(screen.getByLabelText("Serial number optional"), {
      target: { value: "SN1" },
    });
    fireEvent.change(screen.getByLabelText("Model"), {
      target: { value: "T7" },
    });
    expect(screen.getByText("Shown as: New Holland T7")).toBeInTheDocument();
    expect(screen.getByLabelText("Transmission optional")).toHaveValue("CVT");
  });

  it("keeps an unlisted transmission as an option", () => {
    renderWizard(makeSellDraft({ transmission: "Dyna-6" }), "/sell?step=2");
    expect(screen.getByLabelText("Transmission optional")).toHaveValue(
      "Dyna-6"
    );
  });
});

describe("SellWizard, where it stands", () => {
  it("shows the chosen place and lets the seller pick an earlier lot's address", () => {
    renderWizard(makeSellDraft({ collectionAddress: null }), "/sell?step=2");
    const group = screen.getByRole("radiogroup", { name: "Where it stands" });
    fireEvent.click(
      within(group).getByLabelText(/14 Kerk Street, Malmesbury 7300/)
    );
    expect(screen.getAllByText("Malmesbury, Western Cape").length).toBe(2);
    fireEvent.click(
      screen.getByRole("button", { name: "Change where it stands" })
    );
    expect(
      screen.getByRole("radiogroup", { name: "Where it stands" })
    ).toBeInTheDocument();
  });

  it("completes the Account address with a town and province", () => {
    renderWizard(makeSellDraft({ collectionAddress: null }), "/sell?step=2");
    fireEvent.click(screen.getByLabelText(/Farm Rietfontein/));
    expect(screen.getByLabelText("Street or farm")).toHaveValue(
      "Farm Rietfontein"
    );
    fireEvent.change(screen.getByLabelText("Town"), {
      target: { value: "Mthatha" },
    });
    fireEvent.change(screen.getByLabelText("Postal code optional"), {
      target: { value: "51" },
    });
    expect(
      screen.getByText("The postal code must be 4 digits.")
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Postal code optional"), {
      target: { value: "5100" },
    });
    fireEvent.change(screen.getByLabelText("Province"), {
      target: { value: "eastern_cape" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Next: Condition and price" })
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Condition and price" })
    ).toBeInTheDocument();
  });

  it("asks for a new address when there are none, and names the missing address", () => {
    setQuery(api.sell.getMyCollectionAddresses, []);
    renderWizard(makeSellDraft({ collectionAddress: null }), "/sell?step=2");
    expect(
      screen.queryByRole("radiogroup", { name: "Where it stands" })
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Next: Condition and price" })
    );
    expect(
      screen.getByText("Choose where the machine stands.")
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Street or farm"), {
      target: { value: "Plot 7" },
    });
  });

  it("starts a new address from the list", () => {
    renderWizard(makeSellDraft({ collectionAddress: null }), "/sell?step=2");
    fireEvent.click(screen.getByLabelText("A new address"));
    expect(screen.getByLabelText("Street or farm")).toHaveValue("");
  });
});

describe("SellWizard, condition and price", () => {
  it("ticks condition, checks the reserve and shows the payout estimate", () => {
    renderWizard(makeSellDraft(), "/sell?step=3");
    expect(
      screen.getByRole("checkbox", { name: "Hydraulics work" })
    ).toBeChecked();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Service records available" })
    );
    fireEvent.change(screen.getByLabelText("Anything else? optional"), {
      target: { value: "New battery." },
    });
    expect(
      screen.getByText(
        "If it sells at R 450 000: commission R 36 000 + VAT R 5 400. You receive R 408 600."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(/48 hours to accept the top bid/)
    ).toBeInTheDocument();
    // The seller's amounts keep their cents.
    fireEvent.change(screen.getByLabelText("Reserve price"), {
      target: { value: "450001" },
    });
    expect(
      screen.getByText((text) =>
        text
          .replace(/\s/g, " ")
          .startsWith(
            "If it sells at R 450 001: commission R 36 000,08 + VAT R 5 400,01. You receive R 408 600,91."
          )
      )
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Reserve price"), {
      target: { value: "350000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
    expect(
      screen.getByText("Reserve can't be lower than the opening bid.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("1 thing to fix before you continue.")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "No reserve" }));
    expect(screen.queryByLabelText("Reserve price")).toBeNull();
    expect(screen.queryByText(/You receive/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Opening bid"), {
      target: { value: "R 410 000" },
    });
    expect(screen.getByLabelText("Opening bid")).toHaveValue("410 000");
    fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Check and send" })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Condition and price" })
    ).toBeInTheDocument();
  });
});

describe("SellWizard, check and send", () => {
  it("summarises the listing and the seller, with Edit links", () => {
    renderWizard(makeSellDraft(), "/sell?step=4");
    expect(screen.getByText("New Holland T6070")).toBeInTheDocument();
    expect(screen.getByTestId("machine-line")).toHaveTextContent(
      "2016 · 4 850 hrs · 4WD · 104 kW"
    );
    expect(screen.getByText("8 added")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Engine runs well · Hydraulics work · Tyres over half left · Note: Cab aircon needs a regas. New front tyres in 2025."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("R 450 000 · only you see it")).toBeInTheDocument();
    expect(
      screen.getByText("Farming business · Naidoo Landbou")
    ).toBeInTheDocument();
    expect(screen.getByText("Registered")).toBeInTheDocument();
    expect(
      screen.getByText("14 Kerk Street, Malmesbury 7300")
    ).toBeInTheDocument();
    expect(
      screen.getByText(/We check it within 2 business days/)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Change in Account/ })
    ).toHaveAttribute(
      "href",
      "/account/seller?callbackUrl=%2Fsell%3Fedit%3Dlot_t6070%26step%3D4"
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit collection address" })
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "The machine" })
    ).toBeInTheDocument();
  });

  it("shows No reserve and an unset VAT", () => {
    setQuery(api.sell.getMySellerReadiness, {
      ...READY_SELLER,
      vatRegistered: false,
    });
    renderWizard(makeSellDraft({ reservePrice: 0 }), "/sell?step=4");
    expect(screen.getByText("No reserve")).toBeInTheDocument();
    expect(screen.getByText("Not registered")).toBeInTheDocument();
  });

  it("sends it for approval and lands on My listings", async () => {
    mutationMock(submit).mockResolvedValue({ success: true });
    renderWizard(makeSellDraft(), "/sell?step=4");
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    expect(
      await screen.findByText(
        'at /dashboard/listings {"sentForApproval":true,"lotId":"lot_t6070"}'
      )
    ).toBeInTheDocument();
    expect(mutationMock(submit)).toHaveBeenCalledWith({ lotId: "lot_t6070" });
  });

  it("opens the step a refusal is fixed on, with the server's words", async () => {
    mutationMock(submit).mockRejectedValue(
      new ConvexError("Add the missing photos: Tyres.")
    );
    renderWizard(makeSellDraft(), "/sell?step=4");
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    expect(
      await screen.findByText("Add the missing photos: Tyres.")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Photos" })
    ).toBeInTheDocument();
  });

  it("reports an unexpected failure", async () => {
    mutationMock(submit).mockRejectedValue(new Error("Network down"));
    renderWizard(makeSellDraft(), "/sell?step=4");
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith("Network down", "error");
    });
  });

  it("opens the first unfinished step instead of sending", () => {
    renderWizard(makeSellDraft({ startingPrice: 0 }), "/sell?step=4");
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Condition and price" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter an opening bid above zero.")
    ).toBeInTheDocument();
    expect(mutationMock(submit)).not.toHaveBeenCalled();
  });

  it("shows the gate with the ID check first for a new seller", () => {
    setQuery(api.sell.getMySellerReadiness, NEW_SELLER);
    renderWizard(makeSellDraft(), "/sell?step=4");
    expect(
      screen.getByRole("heading", { name: "Before you send" })
    ).toBeInTheDocument();
    expect(screen.getByText("Not done")).toBeInTheDocument();
    expect(screen.getAllByText("Not set").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("link", { name: "Check your ID" })).toHaveAttribute(
      "href",
      "/register?callbackUrl=%2Fsell%3Fedit%3Dlot_t6070%26step%3D4"
    );
    expect(
      screen.queryByRole("button", { name: "Send for approval" })
    ).toBeNull();
  });

  it("sends a verified seller to Account for seller type and VAT", () => {
    setQuery(api.sell.getMySellerReadiness, {
      ...NEW_SELLER,
      missing: ["sellerType"],
      idVerified: true,
      vatRegistered: true,
    });
    renderWizard(makeSellDraft(), "/sell?step=4");
    expect(screen.getAllByText("Done")).toHaveLength(2);
    expect(
      screen.getByRole("link", { name: "Add seller details" })
    ).toHaveAttribute(
      "href",
      "/account/seller?callbackUrl=%2Fsell%3Fedit%3Dlot_t6070%26step%3D4"
    );
  });

  it("offers Send again with the reason for a lot that was not approved", () => {
    renderWizard(
      makeSellDraft({
        status: "rejected",
        rejectionReason: "The hour meter photo is blurry.",
      }),
      "/sell?step=4"
    );
    expect(
      screen
        .getByText("Not approved: The hour meter photo is blurry.")
        .closest('[data-slot="banner"]')
    ).toHaveClass("whitespace-pre-wrap");
    expect(
      screen.getByRole("button", { name: "Send again" })
    ).toBeInTheDocument();
  });
});

describe("SellWizard, save and exit", () => {
  it("saves and goes to My listings with a toast", async () => {
    renderWizard(makeSellDraft(), "/sell?step=3");
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Service records available" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and exit" }));
    expect(
      await screen.findByText(/^at \/dashboard\/listings/)
    ).toBeInTheDocument();
    expect(m.toast).toHaveBeenCalledWith(
      "Draft saved. Find it in My listings."
    );
  });

  it("leaves an untouched new listing without a toast", async () => {
    renderWizard(null);
    fireEvent.click(screen.getByRole("button", { name: "Save and exit" }));
    expect(
      await screen.findByText(/^at \/dashboard\/listings/)
    ).toBeInTheDocument();
    expect(m.toast).not.toHaveBeenCalled();
  });

  it("refuses a file that isn't a photo and saves nothing", async () => {
    renderWizard(null);
    fireEvent.change(screen.getByLabelText("Add Front photo"), {
      target: { files: [new File(["x"], "f.txt", { type: "text/plain" })] },
    });
    expect(m.toast).toHaveBeenCalledWith("Choose a photo.", "error");
    fireEvent.click(screen.getByRole("button", { name: "Save and exit" }));
    expect(
      await screen.findByText(/^at \/dashboard\/listings/)
    ).toBeInTheDocument();
    expect(mutationMock(saveDraft)).not.toHaveBeenCalled();
  });

  it("shows a failed autosave and keeps the seller on the page", async () => {
    mutationMock(saveDraft).mockRejectedValue(
      new ConvexError("You have reached the maximum of 20 drafts.")
    );
    renderWizard(makeSellDraft(), "/sell?step=3");
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Service records available" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save and exit" }));
    await waitFor(() => {
      expect(m.toast).toHaveBeenCalledWith(
        "You have reached the maximum of 20 drafts.",
        "error"
      );
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "You have reached the maximum of 20 drafts."
    );
  });
});

describe("SellWizard, desktop side card", () => {
  it("lists the steps with the done ones ticked and who is selling", () => {
    renderWizard(makeSellDraft(), "/sell?step=4");
    const card = screen.getByRole("complementary", { name: "Your listing" });
    expect(within(card).getByText("8 of 8 photos")).toBeInTheDocument();
    expect(within(card).getAllByText("(done)")).toHaveLength(3);
    expect(
      within(card).getByText("Farming business · VAT registered")
    ).toBeInTheDocument();
    expect(within(card).getByText("Naidoo Landbou")).toBeInTheDocument();
  });

  it("says when the seller details are not set", () => {
    setQuery(api.sell.getMySellerReadiness, NEW_SELLER);
    renderWizard(null);
    const card = screen.getByRole("complementary", { name: "Your listing" });
    expect(
      within(card).getByText(/Seller details not set/)
    ).toBeInTheDocument();
  });
});

describe("SellWizard, PR #453 round 2", () => {
  it("P1-1. reads a pasted price as rands and never saves cents as digits", async () => {
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=3");
    const opening = screen.getByLabelText("Opening bid");
    fireEvent.change(opening, { target: { value: "R 400 000.00" } });
    expect(opening).toHaveValue("400 000.00");
    fireEvent.change(opening, { target: { value: "R 400 000.50" } });
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Service records available" })
    );
    await waitFor(
      () => {
        expect(mutationMock(saveDraft)).toHaveBeenCalled();
      },
      { timeout: 3000 }
    );
    // The unreadable amount is left out, so the lot keeps R 400 000.
    expect(mutationMock(saveDraft).mock.lastCall?.[0]).not.toHaveProperty(
      "startingPrice"
    );
    fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
    expect(
      screen.getByText("Enter whole rands, without cents.")
    ).toBeInTheDocument();
    fireEvent.change(opening, { target: { value: "400 000.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
    expect(screen.getByText("R 400 000")).toBeInTheDocument();
  });

  it("P1-2. resumes 'Set a reserve' with an empty amount, not No reserve", () => {
    renderWizard(
      makeSellDraft({ reservePrice: 0, reserveChoice: "set" }),
      "/sell?edit=lot_t6070&step=3"
    );
    expect(
      screen.getByRole("radio", { name: "Set a reserve" })
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Reserve price")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
    expect(
      screen.getByText("Enter the reserve, or choose No reserve.")
    ).toBeInTheDocument();
  });

  it("P2-4. Save and exit waits for a photo still uploading, then saves it", async () => {
    let finish: (id: string) => void = () => undefined;
    m.upload.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=1");
    fireEvent.change(screen.getByLabelText("Replace Front photo"), {
      target: { files: [new File(["x"], "f.jpg", { type: "image/jpeg" })] },
    });
    expect(await screen.findByText("Uploading 1 photo…")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save and exit" }));
    expect(
      await screen.findByRole("button", { name: "Finishing uploads…" })
    ).toBeDisabled();
    expect(screen.queryByText(/^at \/dashboard/)).toBeNull();
    expect(m.toast).not.toHaveBeenCalled();

    finish("s_new_front");
    expect(
      await screen.findByText(/^at \/dashboard\/listings/)
    ).toBeInTheDocument();
    expect(mutationMock(saveDraft).mock.lastCall?.[0]).toMatchObject({
      imageAngles: { s_new_front: "front" },
    });
    expect(m.toast).toHaveBeenCalledWith(
      "Draft saved. Find it in My listings."
    );
  });

  it("P2-4. keeps an upload going across steps and holds Send until it is in", async () => {
    let finish: (id: string) => void = () => undefined;
    m.upload.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    mutationMock(submit).mockResolvedValue({ success: true });
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=1");
    fireEvent.change(screen.getByLabelText("Replace Front photo"), {
      target: { files: [new File(["x"], "f.jpg", { type: "image/jpeg" })] },
    });
    await screen.findByText("Uploading 1 photo…");
    fireEvent.click(screen.getByRole("button", { name: "Next: The machine" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Next: Condition and price" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Next: Review" }));
    expect(
      screen.getByRole("button", { name: "Send for approval" })
    ).toBeDisabled();
    expect(
      screen.getByText("Wait for the photos to finish uploading.")
    ).toBeInTheDocument();

    finish("s_new_front");
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Send for approval" })
      ).toBeEnabled();
    });
    await waitFor(
      () => {
        expect(mutationMock(saveDraft).mock.lastCall?.[0]).toMatchObject({
          imageAngles: { s_new_front: "front" },
        });
      },
      { timeout: 3000 }
    );
  });

  it("P2-4. saves a photo that finishes after the seller has left", async () => {
    let finish: (id: string) => void = () => undefined;
    m.upload.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        })
    );
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=1");
    fireEvent.change(screen.getByLabelText("Replace Front photo"), {
      target: { files: [new File(["x"], "f.jpg", { type: "image/jpeg" })] },
    });
    await screen.findByText("Uploading 1 photo…");
    fireEvent.click(screen.getByRole("link", { name: "My listings" }));
    expect(
      await screen.findByText(/^at \/dashboard\/listings/)
    ).toBeInTheDocument();

    finish("s_late_front");
    await waitFor(() => {
      expect(mutationMock(saveDraft).mock.lastCall?.[0]).toMatchObject({
        imageAngles: { s_late_front: "front" },
      });
    });
  });

  it("P2-6. clears the old address once the seller starts a new one", async () => {
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=2");
    fireEvent.click(
      screen.getByRole("button", { name: "Change where it stands" })
    );
    fireEvent.click(screen.getByLabelText("A new address"));
    fireEvent.change(screen.getByLabelText("Street or farm"), {
      target: { value: "Plot 9" },
    });
    await waitFor(
      () => {
        expect(mutationMock(saveDraft).mock.lastCall?.[0]).toMatchObject({
          collectionAddress: null,
        });
      },
      { timeout: 3000 }
    );
  });

  it("P2-7. marks a URL-only photo 'Upload again' and doesn't count it", () => {
    const draft = makeSellDraft();
    renderWizard(
      {
        ...draft,
        photos: draft.photos.map((p) =>
          p.angle === "front"
            ? { ...p, url: "https://old/front.jpg", uploaded: false }
            : p
        ),
      },
      "/sell?edit=lot_t6070&step=1"
    );
    expect(document.getElementById("photo-count")).toHaveTextContent(
      "7 of 8 photos · add 1 more to continue"
    );
    expect(screen.getByText("Upload again")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Next: The machine" })
    ).toBeDisabled();
  });

  it("P3. moves focus to the heading on every step change, Edit included", () => {
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=1");
    fireEvent.click(screen.getByRole("button", { name: "Next: The machine" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "The machine" })
    ).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Photos" })
    ).toHaveFocus();
  });

  it("P3. Review's Edit focuses the step heading", () => {
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=4");
    fireEvent.click(screen.getByRole("button", { name: "Edit reserve" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Condition and price" })
    ).toHaveFocus();
  });

  it("P3. focuses the first invalid field when a step can't go on", () => {
    renderWizard(
      makeSellDraft({ make: "", year: 2036 }),
      "/sell?edit=lot_t6070&step=2"
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Next: Condition and price" })
    );
    expect(screen.getByLabelText("Make")).toHaveFocus();
  });

  it("P3. Send with an unfinished step focuses its first invalid field", () => {
    renderWizard(makeSellDraft({ startingPrice: 0 }), "/sell?step=4");
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    expect(screen.getByLabelText("Opening bid")).toHaveFocus();
  });

  it("P3. keeps the Account link by seller type and VAT only", () => {
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=4");
    const card = screen.getByRole("complementary", { name: "Your listing" });
    expect(
      within(card).queryByRole("link", { name: /Change in Account/ })
    ).toBeNull();
    const links = screen.getAllByRole("link", { name: /Change in Account/ });
    expect(links).toHaveLength(1);
    // It sits before the collection address row, after VAT.
    const address = screen.getByText("14 Kerk Street, Malmesbury 7300");
    expect(
      links[0].compareDocumentPosition(address) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("P3. never splits a spec value over two lines", () => {
    renderWizard(makeSellDraft(), "/sell?edit=lot_t6070&step=4");
    for (const part of ["2016", "4 850 hrs", "4WD", "104 kW"]) {
      expect(screen.getByText(part)).toHaveClass("whitespace-nowrap");
    }
  });
});

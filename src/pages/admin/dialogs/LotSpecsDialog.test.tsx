import { fireEvent, render, screen } from "@testing-library/react";
import { useQuery } from "convex/react";
import type { Id } from "convex/_generated/dataModel";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { LotSpecsDialog, type LotSpecsDialogProps } from "./LotSpecsDialog";

vi.mock("convex/react", () => ({ useQuery: vi.fn() }));

const lot = { _id: "lot1" as Id<"lots">, title: "John Deere 6155R" };

const PHOTOS = [
  { ref: "a", url: "https://cdn.test/a.jpg", angle: "front" },
  { ref: "b", url: null, angle: undefined },
];

/**
 * Renders the dialog for a lot with these saved details.
 *
 * @param details - What `getLotEditDetails` answers
 * @param props - Prop overrides
 * @returns The render result and the handlers
 */
function setup(details: unknown, props: Partial<LotSpecsDialogProps> = {}) {
  (useQuery as Mock).mockReturnValue(details);
  const onSave = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <LotSpecsDialog
      lot={lot}
      isSaving={false}
      onClose={onClose}
      onSave={onSave}
      {...props}
    />
  );
  return { ...view, onSave, onClose };
}

const change = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const saveButton = () => screen.getByRole("button", { name: "Save" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("LotSpecsDialog", () => {
  it("saves only the changed fields", () => {
    const { onSave } = setup({ photos: [], serialNumber: "SN1" });
    expect(saveButton()).toBeDisabled();
    change("Power (kW)", "129");
    change("Drive", "4wd");
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith({ powerKw: 129, drive: "4wd" });
  });

  it("starts from the lot's saved specs and clears a blanked one", () => {
    const { onSave } = setup({
      photos: [],
      serialNumber: "SN1",
      rearTyrePct: 40,
      drive: "tracks",
    });
    expect(screen.getByLabelText("Serial number")).toHaveValue("SN1");
    expect(screen.getByLabelText("Rear tyre (%)")).toHaveValue(40);
    change("Serial number", "");
    change("Rear tyre (%)", "");
    change("Drive", "");
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith({
      serialNumber: null,
      rearTyrePct: null,
      drive: null,
    });
  });

  it("keeps what was typed when the lot's details update", () => {
    const { rerender, onSave } = setup({ photos: [], powerKw: 90 });
    change("Serial number", "NEW");
    (useQuery as Mock).mockReturnValue({ photos: [], powerKw: 95 });
    rerender(
      <LotSpecsDialog
        lot={lot}
        isSaving={false}
        onClose={vi.fn()}
        onSave={onSave}
      />
    );
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith({ serialNumber: "NEW" });
  });

  it("edits photo angles and moves an angle that was in use", () => {
    const { onSave } = setup({ photos: PHOTOS });
    expect(screen.getByLabelText("Photo 1 angle")).toHaveValue("front");
    expect(screen.getByRole("img", { name: "Photo 1" })).toHaveAttribute(
      "src",
      "https://cdn.test/a.jpg"
    );
    expect(screen.queryByRole("img", { name: "Photo 2" })).toBeNull();
    change("Photo 2 angle", "front");
    expect(screen.getByLabelText("Photo 1 angle")).toHaveValue("");
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith({ imageAngles: { b: "front" } });
  });

  it("applies the admin's picks to the photos as they are now", () => {
    const { rerender, onSave } = setup({ photos: PHOTOS });
    change("Photo 2 angle", "rear");
    (useQuery as Mock).mockReturnValue({
      photos: [
        { ref: "b", url: null, angle: undefined },
        { ref: "c", url: null, angle: "tyres" },
      ],
    });
    rerender(
      <LotSpecsDialog
        lot={lot}
        isSaving={false}
        onClose={vi.fn()}
        onSave={onSave}
      />
    );
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith({
      imageAngles: { b: "rear", c: "tyres" },
    });
  });

  it("can remove an angle, and changing it back is no change", () => {
    const { onSave } = setup({ photos: PHOTOS });
    change("Photo 1 angle", "");
    change("Photo 1 angle", "front");
    expect(saveButton()).toBeDisabled();
    change("Photo 1 angle", "");
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith({ imageAngles: {} });
  });

  it("blocks saving an out-of-range value", () => {
    setup({ photos: [] });
    change("Power (kW)", "5000");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("waits for the saved details before showing the form", () => {
    const { onClose } = setup(undefined);
    expect(screen.queryByLabelText("Power (kW)")).toBeNull();
    expect(screen.getByRole("status")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("says so when the lot no longer exists", () => {
    setup(null);
    expect(screen.getByText("This lot no longer exists.")).toBeInTheDocument();
  });

  it("disables actions while saving", () => {
    setup({ photos: PHOTOS }, { isSaving: true });
    expect(saveButton()).toBeDisabled();
    expect(screen.getByLabelText("Photo 1 angle")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("renders nothing without a lot", () => {
    setup(undefined, { lot: null });
    expect(screen.queryByText("Lot specs")).not.toBeInTheDocument();
  });
});

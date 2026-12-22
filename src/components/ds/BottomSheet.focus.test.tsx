import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { BottomSheet } from "./BottomSheet";

/**
 * A sheet opened by plain state, as the lot and sale pages do.
 *
 * @param props - Component props
 * @param props.removeOpener - Unmount the opener while the sheet is open
 * @returns The harness
 */
function Harness({ removeOpener = false }: { removeOpener?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {removeOpener && open ? null : (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
          }}
        >
          Fees
        </button>
      )}
      <BottomSheet open={open} onOpenChange={setOpen} title="Fees & rules">
        body
      </BottomSheet>
    </>
  );
}

const openAndClose = async () => {
  const opener = screen.getByRole("button", { name: "Fees" });
  opener.focus();
  fireEvent.click(opener);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
};

describe("BottomSheet focus", () => {
  it("returns focus to the control that opened it", async () => {
    render(<Harness />);
    await openAndClose();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Fees" })).toHaveFocus();
    });
  });

  it("does not fail when the opener is gone by the time it closes", async () => {
    render(<Harness removeOpener />);
    await openAndClose();
    await waitFor(() => {
      expect(document.body).toHaveFocus();
    });
  });
});

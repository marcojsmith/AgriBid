import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { PermissionPrompt } from "./PermissionPrompt";

/**
 * A prompt opened by nothing focusable, with a place to send focus back to.
 *
 * @returns The harness
 */
function Harness() {
  const [open, setOpen] = useState(true);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  return (
    <>
      <h1 ref={setTarget} tabIndex={-1}>
        Lot title
      </h1>
      <PermissionPrompt
        open={open}
        onOpenChange={setOpen}
        onAllow={() => undefined}
        description="Why"
        returnFocusTo={target}
      />
    </>
  );
}

describe("PermissionPrompt focus", () => {
  it("returns focus where it is told to on close", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Lot title" })).toHaveFocus();
    });
  });
});

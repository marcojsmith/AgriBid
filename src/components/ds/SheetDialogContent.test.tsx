import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Dialog, DialogTitle } from "@/components/ui/dialog";

import { SheetDialogContent } from "./SheetDialogContent";

describe("SheetDialogContent", () => {
  it("renders a modal dialog docked as a sheet on phones, with a grab bar", () => {
    render(
      <Dialog open>
        <SheetDialogContent className="extra" aria-describedby={undefined}>
          <DialogTitle>Mark paid</DialogTitle>
          <p>Body</p>
        </SheetDialogContent>
      </Dialog>
    );
    const dialog = screen.getByRole("dialog", { name: "Mark paid" });
    expect(dialog).toHaveAttribute("data-slot", "sheet-dialog");
    expect(dialog).toHaveClass("max-sm:bottom-0", "sm:max-w-md", "extra");
    expect(
      dialog.querySelector('[aria-hidden="true"].sm\\:hidden')
    ).not.toBeNull();
    expect(screen.getByText("Body")).toBeVisible();
    expect(screen.getByRole("button", { name: "Close" })).toBeVisible();
  });
});

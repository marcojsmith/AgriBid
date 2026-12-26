/**
 * Dark-mode rules that live in `index.css` (jsdom does not apply stylesheets,
 * so the source is checked).
 */
import fs from "node:fs";
import path from "node:path";

const css = fs.readFileSync(path.join(process.cwd(), "src/index.css"), "utf-8");

describe("dark styles", () => {
  it("applies the dark tokens and `dark:` utilities on screen only, so print is light", () => {
    expect(css).toMatch(
      /@custom-variant dark\s*{\s*@media screen\s*{\s*&:is\(\.dark \*\)\s*{\s*@slot;/
    );
    expect(css).toMatch(/@media screen\s*{\s*\.dark\s*{\s*--background:/);
    expect(css).toMatch(
      /@media print\s*{\s*:root\s*{\s*color-scheme:\s*light !important;/
    );
  });

  it("dims photos in one place, leaving identity documents as uploaded", () => {
    expect(css).toMatch(
      /\.dark img:not\(\[data-document\]\)\s*{\s*filter:\s*brightness\(0?\.92\);/
    );
  });

  it.each([
    "components/ds/UploadSlot.tsx",
    "pages/admin/dialogs/KycReviewDialog.tsx",
    "pages/admin/dialogs/RegistrationReviewPanel.tsx",
  ])("marks the document image in %s so it is not dimmed", (file) => {
    expect(
      fs.readFileSync(path.join(process.cwd(), "src", file), "utf-8")
    ).toMatch(/<img\s+data-document\s/);
  });

  it("gives Sonner's own toasts the design-system toast fill in dark", () => {
    const block =
      /\.dark \[data-sonner-toaster\]\[data-sonner-theme\]\s*{([^}]*)}/.exec(
        css
      )?.[1];
    for (const type of ["normal", "success", "info", "warning"]) {
      expect(block).toContain(`--${type}-bg: hsl(var(--toast) / 0.96);`);
    }
    expect(block).toContain("--error-bg: hsl(var(--destructive));");
    expect(block).toContain(
      "--error-text: hsl(var(--destructive-foreground));"
    );
  });

  it.each([
    ["dialogs/PromoteAdminDialog.tsx", "destructive"],
    ["dialogs/BulkActionDialog.tsx", "primary"],
    ["lots/CloseLotDialog.tsx", "destructive"],
  ])(
    "keeps the confirm button's fill on hover in %s, under its dark text",
    (file, colour) => {
      // The shared button's `hover:bg-btn/90` would otherwise take over.
      expect(
        fs.readFileSync(
          path.join(process.cwd(), "src/pages/admin", file),
          "utf-8"
        )
      ).toContain(`dark:hover:bg-${colour}/90`);
    }
  );
});

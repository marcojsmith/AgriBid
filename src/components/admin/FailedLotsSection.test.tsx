import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useMutation, useQueries, useQuery } from "convex/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { expectNoA11yViolations } from "@/test/axe";

import { FailedLotsSection } from "./FailedLotsSection";

vi.mock("convex/react", () => ({
  useQueries: vi.fn(),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const at = Date.UTC(2026, 11, 22, 12);
const retry = vi.fn();

function lot(n: number, extra: Record<string, unknown> = {}) {
  return {
    lotId: `lot${String(n)}`,
    title: `Tractor ${String(n)}`,
    lotNumber: n as number | null,
    saleTitle: "Summer sale" as string | null,
    error: `Error ${String(n)}`,
    attempts: 174,
    firstFailedAt: at + n,
    lastFailedAt: at + 60_000,
    ...extra,
  };
}

let list:
  { failures: ReturnType<typeof lot>[]; capped: boolean } | Error | undefined;
let settleEnabled: boolean | undefined;

function setList(failures: ReturnType<typeof lot>[], capped = false) {
  list = { failures, capped };
}

function rowOf(title: string) {
  const row = screen.getByText(title).closest("li");
  if (!row) throw new Error(`No row for ${title}`);
  return within(row);
}

async function settle(title: string) {
  fireEvent.click(rowOf(title).getByRole("button", { name: /^Retry/ }));
  await act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Settle lot" }));
    return Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  settleEnabled = true;
  setList([lot(14), lot(22)]);
  vi.mocked(useQueries).mockImplementation(() => ({ list }));
  vi.mocked(useQuery).mockImplementation(() =>
    settleEnabled === undefined
      ? undefined
      : [{ key: "settle_expired_auctions", enabled: settleEnabled }]
  );
  vi.mocked(useMutation).mockReturnValue(
    retry as unknown as ReturnType<typeof useMutation>
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FailedLotsSection", () => {
  it("lists each failed lot, oldest first, without the attempts count", () => {
    setList([lot(22), lot(14)]);
    render(<FailedLotsSection />);

    expect(
      screen.getByRole("heading", { name: "Failed to settle" })
    ).toBeInTheDocument();
    expect(screen.getByText("2 lots")).toBeInTheDocument();
    expect(
      screen.getByText("The settle job keeps retrying these.")
    ).toBeInTheDocument();
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Tractor 14");
    expect(rows[1]).toHaveTextContent("Tractor 22");
    const row = rowOf("Tractor 14");
    expect(row.getByText("Lot 14")).toBeInTheDocument();
    expect(row.getByText("Summer sale")).toBeInTheDocument();
    expect(row.getByText("Error 14")).toHaveClass("font-mono", "line-clamp-3");
    expect(row.getByText("First failed")).toBeInTheDocument();
    expect(row.getByText("Last tried")).toBeInTheDocument();
    expect(screen.queryByText(/attempts|174/i)).not.toBeInTheDocument();
  });

  it("says one lot and omits a missing lot number and sale", () => {
    setList([lot(14, { lotNumber: null, saleTitle: null })]);
    render(<FailedLotsSection />);

    expect(screen.getByText("1 lot")).toBeInTheDocument();
    expect(screen.queryByText(/^Lot /)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Retry/ }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Retry this lot?"
    );
  });

  it.each([
    ["loading", undefined],
    ["empty", { failures: [], capped: false }],
  ])("renders nothing when the list is %s", (_, value) => {
    list = value;
    const { container } = render(<FailedLotsSection />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says when the list cannot be read", () => {
    list = new Error("limit");
    render(<FailedLotsSection />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load the failed lots."
    );
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("says when the list is capped", () => {
    setList(
      Array.from({ length: 100 }, (_, i) => lot(i + 1)),
      true
    );
    render(<FailedLotsSection />);
    expect(screen.getByText("100+ lots")).toBeInTheDocument();
    expect(
      screen.getByText("Showing 100. There may be more.")
    ).toBeInTheDocument();
  });

  it("says nothing retries these when the settle job is off", () => {
    settleEnabled = false;
    render(<FailedLotsSection />);
    expect(
      screen.getByText("Settlement is off, so nothing retries these.")
    ).toBeInTheDocument();
    expect(
      screen.queryByText("The settle job keeps retrying these.")
    ).not.toBeInTheDocument();
  });

  it("claims nothing about the settle job until it is known", () => {
    settleEnabled = undefined;
    render(<FailedLotsSection />);
    expect(
      screen.queryByText(/retr(y|ies|ying) these/)
    ).not.toBeInTheDocument();
  });

  it("confirms before settling, and cancel does nothing", () => {
    render(<FailedLotsSection />);
    fireEvent.click(
      rowOf("Tractor 14").getByRole("button", { name: /^Retry/ })
    );

    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText("Retry lot 14?")).toBeInTheDocument();
    expect(dialog.getByText("Tractor 14")).toBeInTheDocument();
    expect(
      dialog.getByText(
        "This settles the lot now. If it sells, the winner is set, fees are charged and the payment deadline starts. Notices are sent."
      )
    ).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(retry).not.toHaveBeenCalled();
  });

  it.each([
    ["sold", "Settled: sold"],
    ["unsold", "Settled: unsold"],
    ["under_consideration", "Settled: under consideration"],
    ["pending_review", "Settled: sent back for review"],
  ])(
    "keeps a %s result after the lot leaves the list",
    async (status, text) => {
      retry.mockImplementation(() => {
        setList([lot(22)]);
        return Promise.resolve({ outcome: "settled", status });
      });
      render(<FailedLotsSection />);
      await settle("Tractor 14");

      expect(retry).toHaveBeenCalledWith({ lotId: "lot14" });
      const row = rowOf("Tractor 14");
      expect(row.getByText(text)).toBeInTheDocument();
      expect(row.queryByRole("button")).not.toBeInTheDocument();
      expect(row.queryByText("Error 14")).not.toBeInTheDocument();
      expect(screen.getByText("1 lot")).toBeInTheDocument();
    }
  );

  it("keeps the results when nothing is failing any more", async () => {
    setList([lot(14)]);
    retry.mockImplementation(() => {
      setList([]);
      return Promise.resolve({ outcome: "settled", status: "sold" });
    });
    render(<FailedLotsSection />);
    await settle("Tractor 14");

    expect(screen.getByText("Settled: sold")).toBeInTheDocument();
    expect(screen.queryByText(/\d+ lots?$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/retrying these/)).not.toBeInTheDocument();
  });

  it("shows the new error when it fails again and allows another retry", async () => {
    retry.mockResolvedValue({ outcome: "failed", error: "No commission rate" });
    render(<FailedLotsSection />);
    await settle("Tractor 14");

    const row = rowOf("Tractor 14");
    expect(row.getByText("Failed again")).toBeInTheDocument();
    expect(row.getByText("No commission rate")).toBeInTheDocument();
    expect(row.queryByText("Error 14")).not.toBeInTheDocument();
    expect(row.getByRole("button", { name: /^Retry/ })).toBeEnabled();
  });

  it("says when the lot is not due or no longer failing", async () => {
    retry.mockImplementation(() => {
      setList([lot(22)]);
      return Promise.resolve({ outcome: "not_due" });
    });
    render(<FailedLotsSection />);
    await settle("Tractor 14");

    const row = rowOf("Tractor 14");
    expect(row.getByText("Not due or no longer failing")).toBeInTheDocument();
    expect(row.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps the details of a lot that is not due but still listed", async () => {
    retry.mockResolvedValue({ outcome: "not_due" });
    render(<FailedLotsSection />);
    await settle("Tractor 14");

    const row = rowOf("Tractor 14");
    expect(row.getByText("Error 14")).toBeInTheDocument();
    expect(row.getByRole("button", { name: /^Retry/ })).toBeEnabled();
  });

  it("disables the button while the lot is being settled", async () => {
    retry.mockReturnValue(new Promise(() => undefined));
    render(<FailedLotsSection />);
    await settle("Tractor 14");

    expect(
      rowOf("Tractor 14").getByRole("button", { name: /^Retry/ })
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      rowOf("Tractor 22").getByRole("button", { name: /^Retry/ })
    ).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(
      rowOf("Tractor 14").getByRole("button", { name: /^Retry/ })
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("toasts and leaves the row when the retry itself throws", async () => {
    retry.mockRejectedValue(new Error("Not authorized"));
    render(<FailedLotsSection />);
    await settle("Tractor 14");

    expect(toast.error).toHaveBeenCalledWith("Not authorized");
    const row = rowOf("Tractor 14");
    expect(row.getByText("Error 14")).toBeInTheDocument();
    expect(row.getByRole("button", { name: /^Retry/ })).toBeEnabled();
  });

  it("sends one retry when confirm is pressed twice", async () => {
    retry.mockReturnValue(new Promise(() => undefined));
    render(<FailedLotsSection />);
    fireEvent.click(
      rowOf("Tractor 14").getByRole("button", { name: /^Retry/ })
    );
    const confirm = screen.getByRole("button", { name: "Settle lot" });
    // Both before a render, as during the close animation or a held Enter.
    await act(() => {
      confirm.click();
      confirm.click();
      return Promise.resolve();
    });

    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("restores an earlier result when a later retry throws", async () => {
    retry.mockResolvedValueOnce({
      outcome: "failed",
      error: "No commission rate",
    });
    retry.mockRejectedValueOnce(new Error("Offline"));
    render(<FailedLotsSection />);
    await settle("Tractor 14");
    await settle("Tractor 14");

    const row = rowOf("Tractor 14");
    expect(row.getByText("Failed again")).toBeInTheDocument();
    expect(row.getByText("No commission rate")).toBeInTheDocument();
  });

  it("returns focus to the Retry button when the dialog is cancelled", async () => {
    render(<FailedLotsSection />);
    const button = rowOf("Tractor 14").getByRole("button", { name: /^Retry/ });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(button).toHaveFocus();
    });
  });

  it("moves focus to the row title when the Retry button goes", async () => {
    let answer: (value: unknown) => void = () => undefined;
    retry.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    render(<FailedLotsSection />);
    await settle("Tractor 14");
    const button = rowOf("Tractor 14").getByRole("button", { name: /^Retry/ });
    await waitFor(() => {
      expect(button).toHaveFocus();
    });
    await act(() => {
      answer({ outcome: "settled", status: "sold" });
      return Promise.resolve();
    });

    expect(screen.getByText("Tractor 14")).toHaveFocus();
  });

  it("announces each result in one live region that is always there", async () => {
    retry.mockResolvedValue({ outcome: "failed", error: "No commission rate" });
    render(<FailedLotsSection />);
    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();
    await settle("Tractor 14");

    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent("Tractor 14: Failed again");
  });

  it("offers the full error only when it is clamped", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(90);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(54);
    setList([lot(14)]);
    render(<FailedLotsSection />);

    const more = screen.getByRole("button", { name: "Show full error" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(screen.getByText("Error 14")).not.toHaveClass("line-clamp-3");
    expect(
      screen.queryByRole("button", { name: "Show full error" })
    ).not.toBeInTheDocument();
  });

  it("offers no full error when it fits", () => {
    render(<FailedLotsSection />);
    expect(
      screen.queryByRole("button", { name: "Show full error" })
    ).not.toBeInTheDocument();
  });

  it("has no accessibility violations", async () => {
    render(<FailedLotsSection />);
    await expectNoA11yViolations({ page: true });
  });
});

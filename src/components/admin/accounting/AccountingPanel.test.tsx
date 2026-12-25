import { act, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountingPanel } from "./AccountingPanel";
import { saveCsvFile } from "./saveCsvFile";

/** A page read: which function, and its arguments. */
type Read<Kind extends "query" | "mutation"> = (
  ref: FunctionReference<Kind>,
  args: object
) => Promise<object>;

const mutation = vi.fn<Read<"mutation">>();
const query = vi.fn<Read<"query">>();
vi.mock("convex/react", () => ({
  useConvex: () => ({ mutation, query }),
}));
vi.mock("./saveCsvFile", () => ({ saveCsvFile: vi.fn() }));

/** 25 December 2026 in South Africa, so last month is November. */
const NOW = Date.UTC(2026, 11, 25, 8);
const RANGE = { from: "2026-11-01", to: "2026-11-30" };

/**
 * A promise the test settles when it wants to.
 *
 * @returns The promise and its two ends
 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const csvPage = (
  csv: string,
  rowCount: number,
  continueCursor: string,
  isDone: boolean
) => ({ csv, rowCount, continueCursor, isDone });

const checkPage = (over: Record<string, unknown> = {}) => ({
  lotsChecked: 0,
  demoLotsWithoutPayment: 0,
  issues: [],
  undatedSoldLots: { count: 0, capped: false },
  isDone: true,
  continueCursor: "end",
  ...over,
});

const renderPanel = () =>
  render(
    <MemoryRouter>
      <AccountingPanel />
    </MemoryRouter>
  );

const button = (name: string) => screen.getByRole("button", { name });
const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(button(name));
    await Promise.resolve();
  });
};
const settle = async (run: () => void) => {
  await act(async () => {
    run();
    await Promise.resolve();
  });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mutation.mockReset();
  query.mockReset();
  vi.mocked(saveCsvFile).mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("AccountingPanel dates", () => {
  it("starts on last month and reads nothing until asked", () => {
    renderPanel();
    expect(screen.getByRole("radio", { name: "Last month" })).toBeChecked();
    expect(screen.getByLabelText("From")).toHaveValue("2026-11-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-11-30");
    expect(mutation).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it("switches to this month and to custom when a date is edited", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("radio", { name: "This month" }));
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-25");
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-12-10" },
    });
    expect(screen.getByRole("radio", { name: "Custom" })).toBeChecked();
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-25");
  });

  it("blocks every action for a range that ends before it starts", () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-10-01" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The last date can’t be before the first."
    );
    for (const name of [
      "Download Fees",
      "Download Lot payments",
      "Download Deposits",
      "Download Payouts",
      "Run check",
    ]) {
      expect(button(name)).toBeDisabled();
    }
  });
});

describe("AccountingPanel downloads", () => {
  it.each([
    ["Fees", "exportFees", "fees"],
    ["Lot payments", "exportLotPayments", "lot-payments"],
    ["Deposits", "exportDeposits", "deposits"],
    ["Payouts", "exportPayouts", "payouts"],
  ])("downloads %s with its own export", async (label, fn, kind) => {
    mutation.mockResolvedValue(csvPage("head\r\nrow\r\n", 1, "a", true));
    renderPanel();
    await click(`Download ${label}`);
    expect(getFunctionName(mutation.mock.calls[0]?.[0])).toBe(
      `admin/accountingExports:${fn}`
    );
    expect(saveCsvFile).toHaveBeenCalledWith(
      `agribid-${kind}-2026-11-01-to-2026-11-30.csv`,
      ["head\r\nrow\r\n"]
    );
  });

  it("reads every page and saves one file with all of them", async () => {
    const second = deferred<ReturnType<typeof csvPage>>();
    mutation
      .mockResolvedValueOnce(csvPage("head\r\n", 200, "one", false))
      .mockReturnValueOnce(second.promise);
    renderPanel();
    await click("Download Fees");

    expect(screen.getByText(/200 rows so far/)).toHaveTextContent(
      "Keep this page open."
    );
    expect(saveCsvFile).not.toHaveBeenCalled();
    expect(button("Download Payouts")).toBeDisabled();
    expect(screen.getByLabelText("From")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Last month" })).toBeChecked();

    await settle(() => {
      second.resolve(csvPage("more\r\n", 12, "two", true));
    });

    expect(mutation.mock.calls.map((call) => call[1])).toEqual([
      { ...RANGE, cursor: null },
      { ...RANGE, cursor: "one" },
    ]);
    expect(saveCsvFile).toHaveBeenCalledTimes(1);
    expect(saveCsvFile).toHaveBeenCalledWith(expect.any(String), [
      "head\r\n",
      "more\r\n",
    ]);
    expect(
      screen.getByText(/Saved agribid-fees-.*212 rows/)
    ).toBeInTheDocument();
    expect(button("Download Payouts")).toBeEnabled();
    expect(screen.getByLabelText("From")).toBeEnabled();
  });

  it("saves nothing when a later page fails, and can try again", async () => {
    mutation
      .mockResolvedValueOnce(csvPage("head\r\n", 200, "one", false))
      .mockRejectedValueOnce(new Error("offline"));
    renderPanel();
    await click("Download Fees");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Stopped after 200 rows. No file was saved."
    );
    expect(saveCsvFile).not.toHaveBeenCalled();

    mutation.mockResolvedValueOnce(csvPage("head\r\n", 1, "a", true));
    await click("Try Fees again");
    expect(mutation).toHaveBeenLastCalledWith(expect.anything(), {
      ...RANGE,
      cursor: null,
    });
    expect(saveCsvFile).toHaveBeenCalledWith(expect.any(String), ["head\r\n"]);
  });

  it("shows a failed first page, such as a caller who isn't an admin", async () => {
    mutation.mockRejectedValue(new Error("Not authorized"));
    renderPanel();
    await click("Download Deposits");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The download failed. No file was saved."
    );
    expect(saveCsvFile).not.toHaveBeenCalled();
  });

  it("says so when the file can't be saved", async () => {
    mutation.mockResolvedValue(csvPage("head\r\nrow\r\n", 1, "a", true));
    vi.mocked(saveCsvFile).mockImplementation(() => {
      throw new Error("blocked");
    });
    renderPanel();
    await click("Download Fees");
    expect(screen.getByRole("alert")).toHaveTextContent("No file was saved.");
    expect(screen.queryByText(/^Saved/)).not.toBeInTheDocument();
  });

  it("saves no file for an empty range", async () => {
    mutation.mockResolvedValue(csvPage("head\r\n", 0, "a", true));
    renderPanel();
    await click("Download Payouts");
    expect(
      screen.getByText("No rows in these dates. No file was saved.")
    ).toBeInTheDocument();
    expect(saveCsvFile).not.toHaveBeenCalled();
  });

  it("stops asking and saves nothing after Cancel", async () => {
    const first = deferred<ReturnType<typeof csvPage>>();
    mutation.mockReturnValueOnce(first.promise);
    renderPanel();
    await click("Download Fees");
    await click("Cancel Fees download");

    expect(
      screen.getByText("Cancelled. No file was saved.")
    ).toBeInTheDocument();
    expect(button("Download Payouts")).toBeEnabled();

    await settle(() => {
      first.resolve(csvPage("head\r\n", 200, "one", false));
    });
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(saveCsvFile).not.toHaveBeenCalled();
    expect(screen.queryByText(/rows so far/)).not.toBeInTheDocument();
  });

  it("ignores a cancelled download that finishes during the next one", async () => {
    const stale = deferred<ReturnType<typeof csvPage>>();
    const current = deferred<ReturnType<typeof csvPage>>();
    mutation
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(current.promise);
    renderPanel();
    await click("Download Fees");
    await click("Cancel Fees download");
    await click("Download Payouts");
    await settle(() => {
      stale.resolve(csvPage("stale\r\n", 5, "a", true));
    });
    expect(saveCsvFile).not.toHaveBeenCalled();
    expect(button("Cancel Payouts download")).toBeInTheDocument();
  });

  it("saves nothing once the screen has been left", async () => {
    const first = deferred<ReturnType<typeof csvPage>>();
    mutation.mockReturnValueOnce(first.promise);
    const view = renderPanel();
    await click("Download Fees");
    view.unmount();
    await settle(() => {
      first.resolve(csvPage("head\r\n", 1, "a", false));
    });
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(saveCsvFile).not.toHaveBeenCalled();
  });

  it("keeps each row's result while another download runs", async () => {
    const running = deferred<ReturnType<typeof csvPage>>();
    mutation
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(running.promise);
    renderPanel();
    await click("Download Fees");
    await click("Download Payouts");

    expect(screen.getByRole("alert")).toHaveTextContent("No file was saved.");
    expect(button("Try Fees again")).toBeDisabled();
    await click("Cancel Payouts download");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText("Cancelled. No file was saved.")
    ).toBeInTheDocument();
  });

  it("forgets a result when the dates change", async () => {
    mutation.mockResolvedValue(csvPage("head\r\n", 0, "a", true));
    renderPanel();
    await click("Download Payouts");
    fireEvent.click(screen.getByRole("radio", { name: "This month" }));
    expect(screen.queryByText(/No file was saved/)).not.toBeInTheDocument();
  });
});

describe("AccountingPanel reconciliation check", () => {
  const problem = {
    type: "deposit_credit_differs",
    lotId: "lot14",
    lotTitle: "John Deere 6120M",
    lotNumber: 14,
    paymentReference: "AGB-L-7KQ2M",
    payment: 5000,
    deposit: 0,
  };

  it("adds up every page before it reports anything", async () => {
    const second = deferred<ReturnType<typeof checkPage>>();
    query
      .mockResolvedValueOnce(
        checkPage({
          lotsChecked: 100,
          demoLotsWithoutPayment: 40,
          issues: [problem],
          isDone: false,
          continueCursor: "one",
        })
      )
      .mockReturnValueOnce(second.promise);
    renderPanel();
    await click("Run check");

    expect(screen.getByText("100 lots checked so far")).toBeInTheDocument();
    expect(screen.queryByText(/problem/)).not.toBeInTheDocument();
    expect(screen.queryByText("John Deere 6120M")).not.toBeInTheDocument();

    await settle(() => {
      second.resolve(
        checkPage({
          lotsChecked: 12,
          demoLotsWithoutPayment: 8,
          issues: [{ type: "no_payout", lotId: "lot37", lotTitle: "Massey" }],
          undatedSoldLots: { count: 100, capped: true },
        })
      );
    });

    expect(getFunctionName(query.mock.calls[0]?.[0])).toBe(
      "admin/reconciliation:checkReconciliation"
    );
    expect(query.mock.calls.map((call) => call[1])).toEqual([
      { ...RANGE, cursor: null },
      { ...RANGE, cursor: "one" },
    ]);
    expect(screen.getByText("2 problems in 2 lots")).toBeInTheDocument();
    expect(screen.getByText("112 lots sold 1–30 Nov 2026")).toBeInTheDocument();
    expect(screen.getByText("Lot 14 · John Deere 6120M")).toBeInTheDocument();
    expect(screen.getByText("Payment AGB-L-7KQ2M")).toBeInTheDocument();
    expect(
      screen.getByText("Deposit credit doesn’t match the buyer’s deposit")
    ).toBeInTheDocument();
    expect(screen.getByText("R 5 000,00")).toBeInTheDocument();
    expect(screen.getByText("R 0,00")).toBeInTheDocument();
    expect(screen.getByText("48")).toBeInTheDocument();
    expect(screen.getByText("100+")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open lot 14, John Deere 6120M" })
    ).toHaveAttribute("href", "/admin/lots?view=all&lotId=lot14");
    expect(button("Run check again")).toBeEnabled();
  });

  it("reports a clean range", async () => {
    query.mockResolvedValue(checkPage({ lotsChecked: 212 }));
    renderPanel();
    await click("Run check");
    expect(screen.getByText("No problems found")).toBeInTheDocument();
    expect(screen.getByText("212 lots sold 1–30 Nov 2026")).toBeInTheDocument();
  });

  it("doesn't call a range with no sold lots clean", async () => {
    query.mockResolvedValue(checkPage());
    renderPanel();
    await click("Run check");
    expect(screen.getByText("No lots sold 1–30 Nov 2026")).toBeInTheDocument();
    expect(screen.queryByText("No problems found")).not.toBeInTheDocument();
  });

  it("reports nothing from a check that stopped part way", async () => {
    query
      .mockResolvedValueOnce(
        checkPage({
          lotsChecked: 100,
          issues: [problem],
          isDone: false,
          continueCursor: "one",
        })
      )
      .mockRejectedValueOnce(new Error("offline"));
    renderPanel();
    await click("Run check");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Stopped after 100 lots. The check is not complete, so nothing is reported."
    );
    expect(screen.queryByText("John Deere 6120M")).not.toBeInTheDocument();
    expect(screen.queryByText("No problems found")).not.toBeInTheDocument();
  });

  it("reports nothing after Cancel, and asks for no more pages", async () => {
    const first = deferred<ReturnType<typeof checkPage>>();
    query.mockReturnValueOnce(first.promise);
    renderPanel();
    await click("Run check");
    await click("Cancel check");
    await settle(() => {
      first.resolve(checkPage({ lotsChecked: 100, isDone: false }));
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("Check cancelled. Nothing is reported.")
    ).toBeInTheDocument();
    expect(screen.queryByText("No problems found")).not.toBeInTheDocument();
  });

  it("forgets the result when the dates change", async () => {
    query.mockResolvedValue(checkPage({ lotsChecked: 2 }));
    renderPanel();
    await click("Run check");
    fireEvent.click(screen.getByRole("radio", { name: "This month" }));
    expect(screen.queryByText("No problems found")).not.toBeInTheDocument();
    expect(button("Run check")).toBeEnabled();
  });
});

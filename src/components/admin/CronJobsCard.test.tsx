import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { useQueries, useQuery, useMutation } from "convex/react";
import { toast } from "sonner";

import { CronJobsCard } from "./CronJobsCard";

const mockSetCronJobEnabled = vi.fn();

vi.mock("convex/react", () => ({
  useQueries: vi.fn(() => ({})),
  useQuery: vi.fn(),
  useMutation: vi.fn(() => mockSetCronJobEnabled),
}));

vi.mock("convex/_generated/api", () => ({
  api: {
    cronJobs: {
      getCronJobs: "cronJobs:getCronJobs",
      getJobHealth: "cronJobs:getJobHealth",
      setCronJobEnabled: "cronJobs:setCronJobEnabled",
    },
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const jobs = [
  {
    key: "settle_expired_auctions",
    label: "Settle expired auctions",
    description: "Settles lots.",
    schedule: "Every 1 minute",
    enabled: false,
  },
  {
    key: "cleanup_presence_records",
    label: "Clean up presence records",
    description: "Deletes stale presence.",
    schedule: "Every 15 minutes",
    enabled: true,
  },
];

describe("CronJobsCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useMutation as Mock).mockReturnValue(mockSetCronJobEnabled);
  });

  it("shows a loading indicator while jobs load", () => {
    (useQuery as Mock).mockReturnValue(undefined);
    render(<CronJobsCard />);
    // A screen high, so the card below starts out of view instead of jumping.
    expect(screen.getByRole("status").parentElement).toHaveClass("min-h-dvh");
  });

  it("renders each job with its switch state", () => {
    (useQuery as Mock).mockReturnValue(jobs);
    render(<CronJobsCard />);
    expect(
      screen.getByRole("switch", { name: "Settle expired auctions" })
    ).not.toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Clean up presence records" })
    ).toBeChecked();
  });

  it("shows each job's last run and failure under any warning", () => {
    (useQuery as Mock).mockReturnValue(jobs);
    const at = Date.UTC(2026, 11, 22, 8);
    (useQueries as Mock).mockReturnValue({
      health: {
        jobs: [
          {
            key: "settle_expired_auctions",
            label: "Settle expired auctions",
            state: "off",
            lastRunAt: null,
            lastFailureAt: null,
            lastError: null,
          },
          {
            key: "cleanup_presence_records",
            label: "Clean up presence records",
            state: "failing",
            lastRunAt: at,
            lastFailureAt: at,
            lastError: "boom",
          },
        ],
        overdue: { count: 1, capped: false, settleEnabled: false },
      },
    });
    render(<CronJobsCard />);
    expect(screen.getByText("No run recorded yet")).toBeInTheDocument();
    expect(screen.getByText(/Last failure .*: boom/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "The settle job is off."
    );
  });

  it("keeps the switches when job health cannot be read", () => {
    (useQuery as Mock).mockReturnValue(jobs);
    (useQueries as Mock).mockReturnValue({ health: new Error("limit") });
    render(<CronJobsCard />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "could not be checked"
    );
    expect(screen.getAllByRole("switch")).toHaveLength(2);
  });

  it("re-reads job health every five minutes", () => {
    vi.useFakeTimers();
    try {
      (useQuery as Mock).mockReturnValue(jobs);
      render(<CronJobsCard />);
      const tick = () =>
        (useQueries as Mock).mock.lastCall?.[0] as {
          health: { args: { tick: number } };
        };
      const first = tick().health.args.tick;
      act(() => {
        vi.advanceTimersByTime(5 * 60_000);
      });
      expect(tick().health.args.tick).toBe(first + 5 * 60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves a toggle and reports success", async () => {
    (useQuery as Mock).mockReturnValue(jobs);
    mockSetCronJobEnabled.mockResolvedValue({ success: true });
    render(<CronJobsCard />);
    fireEvent.click(
      screen.getByRole("switch", { name: "Settle expired auctions" })
    );
    await waitFor(() => {
      expect(mockSetCronJobEnabled).toHaveBeenCalledWith({
        key: "settle_expired_auctions",
        enabled: true,
      });
      expect(toast.success).toHaveBeenCalledWith("Job enabled");
    });
  });

  it("reports a failed save", async () => {
    (useQuery as Mock).mockReturnValue(jobs);
    mockSetCronJobEnabled.mockRejectedValue(new Error("Network error"));
    render(<CronJobsCard />);
    fireEvent.click(
      screen.getByRole("switch", { name: "Clean up presence records" })
    );
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("Network error");
    });
  });
});

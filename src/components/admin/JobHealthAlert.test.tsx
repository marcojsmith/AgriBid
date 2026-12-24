import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import type { JobHealth } from "@/lib/jobHealth";

import { JobHealthAlert } from "./JobHealthAlert";

const AT = Date.UTC(2026, 11, 22, 8);

function job(
  state: JobHealth["jobs"][number]["state"],
  extra: Partial<JobHealth["jobs"][number]> = {}
): JobHealth["jobs"][number] {
  return {
    key: "purge_lot_viewers",
    label: `Job ${state}`,
    state,
    lastRunAt: null,
    lastFailureAt: null,
    lastError: null,
    ...extra,
  };
}

function show(
  data: JobHealth | Error | undefined,
  link?: boolean,
  failedLots?: boolean
) {
  return render(
    <MemoryRouter>
      <JobHealthAlert data={data} showLink={link} hasFailedLots={failedLots} />
    </MemoryRouter>
  );
}

const none = { count: 0, capped: false, settleEnabled: true };

describe("JobHealthAlert", () => {
  it("shows nothing while loading or when healthy", () => {
    expect(show(undefined).container).toBeEmptyDOMElement();
    expect(
      show({ jobs: [job("ok"), job("off")], overdue: none }).container
    ).toBeEmptyDOMElement();
  });

  it("says when the check itself failed", () => {
    show(new Error("x"));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Background jobs could not be checked."
    );
  });

  it("says plainly that the settle job is off", () => {
    show({
      jobs: [],
      overdue: { count: 2, capped: false, settleEnabled: false },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "2 lots are past their close and not settled. The settle job is off."
    );
  });

  it("handles one lot and a capped count", () => {
    const { unmount } = show({
      jobs: [],
      overdue: { count: 1, capped: false, settleEnabled: true },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 lot is past its close and not settled."
    );
    unmount();
    show({
      jobs: [],
      overdue: { count: 100, capped: true, settleEnabled: true },
    });
    expect(screen.getByRole("status")).toHaveTextContent("100+ lots are past");
  });

  it("warns when too many sales are open to check them all", () => {
    show({
      jobs: [],
      overdue: { count: 0, capped: true, settleEnabled: true },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Too many open sales");
  });

  it("names stalled and failing jobs and links to the jobs page", () => {
    show(
      {
        jobs: [
          job("stalled", { lastRunAt: AT }),
          job("stalled", {
            key: "settle_expired_auctions",
            label: "Never ran",
          }),
          job("stalled", {
            key: "send_sale_reminders",
            label: "Only failed",
            lastFailureAt: AT,
          }),
          job("failing", { lastFailureAt: AT }),
        ],
        overdue: none,
      },
      true
    );
    const alert = screen.getByRole("status");
    expect(alert).toHaveTextContent("Job stalled has stalled. Last run");
    expect(alert).toHaveTextContent("Never ran has not run since");
    expect(alert).toHaveTextContent("Only failed has stalled. Last failed");
    expect(alert).toHaveTextContent("Job failing failed");
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/admin/performance"
    );
  });

  it.each([
    [false, "Background jobs"],
    [true, "See failed lots"],
  ])("labels the link when failed lots are %s", (failedLots, name) => {
    show(new Error("x"), true, failedLots);
    expect(screen.getByRole("link", { name })).toHaveAttribute(
      "href",
      "/admin/performance"
    );
  });
});

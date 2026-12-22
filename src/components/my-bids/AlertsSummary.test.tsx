import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  PushStatusOverride,
  type PushState,
  type TurnOnResult,
} from "@/hooks/usePushStatus";
import {
  mutationMock,
  resetConvexState,
  setQuery,
} from "@/pages/register/testing";

import { AlertsSummary } from "./AlertsSummary";

vi.mock("convex/react", async () => {
  const t = await import("@/pages/register/testing");
  return {
    useQuery: t.mockUseQuery,
    useMutation: t.mockUseMutation,
    useConvexAuth: () => ({ isAuthenticated: true }),
  };
});
const showToast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ds/showToast", () => ({ showToast }));

const turnOn = vi.fn<() => Promise<TurnOnResult>>();

/**
 * Renders the summary with a given phone state.
 *
 * @param state - What the phone says
 * @param compact - The Bidding tab's short form
 */
function renderSummary(state: PushState = "on", compact = false) {
  render(
    <MemoryRouter>
      <PushStatusOverride.Provider
        value={{ state, busy: false, turnOn, turnOff: vi.fn() }}
      >
        <AlertsSummary compact={compact} />
      </PushStatusOverride.Provider>
    </MemoryRouter>
  );
}

const PREFS = api.userPreferences.getMyPreferences;
const SETTINGS = api.admin.platformSettings.getPlatformSettings;

describe("AlertsSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetConvexState();
    turnOn.mockResolvedValue("on");
    setQuery(PREFS, null);
    setQuery(SETTINGS, { watchAlertsEnabled: true });
  });

  it.each([
    ["preferences", PREFS],
    ["settings", SETTINGS],
  ])("shows a skeleton while %s load", (_name, query) => {
    setQuery(query, undefined);
    renderSummary();
    expect(screen.queryByText(/Alerts/)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows a skeleton while the phone is being checked", () => {
    renderSummary("loading");
    expect(screen.queryByText(/Alerts/)).toBeNull();
  });

  it.each<[PushState, string, string, string | null]>([
    [
      "on",
      "Alerts on for this phone",
      "Outbid and 1-hour alerts: at most one per lot every 30 minutes, none 21:00 to 06:00. Check My bids near closing.",
      null,
    ],
    [
      "off",
      "Alerts off on this phone",
      "We can't alert you if you're outbid.",
      "Turn on",
    ],
    [
      "blocked",
      "Alerts blocked in your browser",
      "Allow notifications for AgriBid in your browser settings, then come back. Until then, check My bids.",
      null,
    ],
    [
      "install",
      "Alerts need the Home Screen app",
      "On iPhone, add AgriBid to your Home Screen first. Until then, check My bids.",
      "Show me how",
    ],
    [
      "unsupported",
      "Alerts not available on this device",
      "Check My bids to see if you're outbid.",
      null,
    ],
  ])("phone %s", (state, title, text, button) => {
    renderSummary(state);
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.getByText(text)).toBeVisible();
    if (button === null) expect(screen.queryByRole("button")).toBeNull();
    else expect(screen.getByRole("button", { name: button })).toBeVisible();
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute(
      "href",
      "/account/notifications"
    );
  });

  it.each<PushState>(["on", "off", "blocked", "install", "unsupported"])(
    "promises nothing while the admin switch is off (phone %s)",
    (state) => {
      setQuery(SETTINGS, { watchAlertsEnabled: false });
      renderSummary(state);
      expect(screen.getByText("Alerts are paused")).toBeVisible();
      expect(
        screen.getByText("We won't alert you if you're outbid. Check My bids.")
      ).toBeVisible();
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.getByRole("link", { name: "Change" })).toBeVisible();
    }
  );

  it("drops the 1-hour part when the buyer switched it off", () => {
    setQuery(PREFS, { notificationsWatchlistEnding: "disabled" });
    renderSummary("on");
    expect(
      screen.getByText(
        "Outbid alerts: at most one per lot every 30 minutes, none 21:00 to 06:00. Check My bids near closing."
      )
    ).toBeVisible();
  });

  it("says off when the buyer switched outbid alerts off", async () => {
    setQuery(PREFS, { notificationsWatchedLots: false });
    renderSummary("on");
    expect(screen.getByText("Outbid alerts off")).toBeVisible();
    expect(screen.getByText("You turned them off.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => {
      expect(
        mutationMock(api.userPreferences.updateMyPreferences)
      ).toHaveBeenCalledWith({
        notificationsWatchedLots: true,
        notificationsBidOutbid: true,
      });
    });
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("turns this phone on from the button", async () => {
    renderSummary("off");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Alerts are on for this phone.");
    });
    expect(turnOn).toHaveBeenCalledTimes(1);
  });

  it("says when the browser's question was closed without a choice", async () => {
    turnOn.mockResolvedValue("dismissed");
    renderSummary("off");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Alerts are still off. Tap Turn on and choose Allow.",
        "error"
      );
    });
  });

  it("compact: one quiet line when alerts are on", () => {
    renderSummary("on", true);
    expect(
      screen.getByText(
        "Outbid alerts are on for this phone. Check back near closing."
      )
    ).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("compact: the full row when alerts are not working", () => {
    renderSummary("off", true);
    expect(screen.getByText("Alerts off on this phone")).toBeVisible();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Change" })).toBeVisible();
  });

  it("says when turning on failed", async () => {
    turnOn.mockResolvedValue("failed");
    renderSummary("off");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Couldn't turn on alerts. Try again.",
        "error"
      );
    });
  });

  it("opens the Home Screen guide on iPhone", () => {
    renderSummary("install");
    fireEvent.click(screen.getByRole("button", { name: "Show me how" }));
    expect(
      screen.getByRole("dialog", { name: "Get alerts on iPhone" })
    ).toBeVisible();
  });
});

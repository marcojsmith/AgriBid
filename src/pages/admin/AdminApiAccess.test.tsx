import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ConvexError } from "convex/values";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AdminApiAccess from "./AdminApiAccess";

const AT = Date.UTC(2026, 11, 25, 6, 0); // Fri 25 Dec, 08:00 SAST
const DAY = 86_400_000;
const SECRET = "whsec_SHOWN-ONCE-SECRET";
const KEY = "abk_SHOWN-ONCE-KEY";

let data: Record<string, unknown>;
const createKey = vi.fn();
const createHook = vi.fn();
const revokeKey = vi.fn();
const revokeHook = vi.fn();
const showToast = vi.fn();

vi.mock("convex/react", () => {
  const name = (ref: unknown) =>
    getFunctionName(ref as FunctionReference<"query">);
  const fn = (ref: unknown) =>
    ({
      "apiKeys:createApiKey": createKey,
      "webhooks:createWebhookEndpoint": createHook,
      "apiKeys:revokeApiKey": revokeKey,
      "webhooks:revokeWebhookEndpoint": revokeHook,
    })[name(ref)];
  return {
    useQuery: (ref: unknown) => data[name(ref)],
    useAction: fn,
    useMutation: fn,
  };
});

vi.mock("@/components/ds/showToast", () => ({
  showToast: (...args: unknown[]) => showToast(...args) as unknown,
}));

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({
    children,
    title,
  }: {
    children: ReactNode;
    title: string;
  }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
}));

const key = (over: Record<string, unknown> = {}) => ({
  keyId: "k1",
  name: "Partner feed",
  prefix: "abk_7Qm2",
  createdAt: AT - DAY,
  lastUsedAt: AT,
  revokedAt: null,
  ...over,
});

const hook = (over: Record<string, unknown> = {}) => ({
  endpointId: "e1",
  url: "https://partner.example.co.za/hooks",
  events: ["sale.published", "lot.sold"],
  createdAt: AT - DAY,
  revokedAt: null,
  ...over,
});

const last = (over: Record<string, unknown> = {}) => ({
  state: "delivered",
  at: AT,
  httpStatus: 200,
  reason: null,
  ...over,
});

function load(
  keys: unknown[] = [key()],
  hooks: unknown[] = [hook()],
  deliveries: unknown[] = [{ endpointId: "e1", last: null }]
) {
  data = {
    "apiKeys:listApiKeys": keys,
    "webhooks:listWebhookEndpoints": hooks,
    "webhooks:listLastDeliveries": deliveries,
  };
}

const click = (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
};
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
/**
 * Everything the page could leak a shown-once value into.
 *
 * @returns The URL and browser storage as one string
 */
const persisted = () =>
  [
    window.location.href,
    JSON.stringify(window.localStorage),
    JSON.stringify(window.sessionStorage),
  ].join(" ");

const logs: unknown[][] = [];

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  logs.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args);
    });
  }
  createKey.mockResolvedValue({ keyId: "k2", key: KEY });
  createHook.mockResolvedValue({ endpointId: "e2", secret: SECRET });
  revokeKey.mockResolvedValue(null);
  revokeHook.mockResolvedValue(null);
  load();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AdminApiAccess lists", () => {
  it("shows keys and webhooks", () => {
    load(
      [key(), key({ keyId: "k2", name: "Test", lastUsedAt: null })],
      [hook()]
    );
    render(<AdminApiAccess />);
    expect(screen.getByText("Partner feed")).toBeInTheDocument();
    expect(screen.getAllByText("abk_7Qm2…")).toHaveLength(2);
    expect(screen.getByText("Never used")).toBeInTheDocument();
    expect(
      screen.getByText("https://partner.example.co.za/hooks")
    ).toBeInTheDocument();
    expect(screen.getByText("Sale published")).toBeInTheDocument();
    expect(screen.getByText("Lot sold")).toBeInTheDocument();
  });

  it("shows empty states", () => {
    load([], [], []);
    render(<AdminApiAccess />);
    expect(screen.getByText("No API keys.")).toBeInTheDocument();
    expect(screen.getByText("No webhooks.")).toBeInTheDocument();
  });

  it("shows loading until both lists arrive", () => {
    data = {};
    render(<AdminApiAccess />);
    expect(screen.getAllByRole("status")).toHaveLength(2);
  });

  it("keeps revoked rows behind a collapsed line", () => {
    load(
      [key(), key({ keyId: "k2", name: "Old key", revokedAt: AT })],
      [hook({ revokedAt: AT, url: "https://old.example.com/x" })],
      []
    );
    render(<AdminApiAccess />);
    expect(screen.queryByText("Old key")).not.toBeInTheDocument();
    expect(screen.getByText("No webhooks.")).toBeInTheDocument();
    const toggles = screen.getAllByRole("button", { name: "Revoked (1)" });
    expect(toggles[0]).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggles[0]);
    expect(screen.getByText("Old key")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Revoke Old key" })
    ).not.toBeInTheDocument();
    fireEvent.click(toggles[1]);
    expect(screen.getByText("https://old.example.com/x")).toBeInTheDocument();
  });
});

describe("AdminApiAccess last delivery", () => {
  it.each([
    [null, "No deliveries yet"],
    [last(), "Last delivery: delivered · Fri 25 Dec, 08:00 · HTTP 200"],
    [
      last({ state: "failed", httpStatus: 500, reason: "http_status" }),
      "Last delivery: failed · Fri 25 Dec, 08:00 · HTTP 500",
    ],
    [
      last({ state: "failed", httpStatus: null, reason: "timeout" }),
      "Last delivery: failed · Fri 25 Dec, 08:00 · Timed out",
    ],
    [
      last({ state: "retrying", httpStatus: 503, reason: "http_status" }),
      "Last delivery: failed, retrying · Fri 25 Dec, 08:00 · HTTP 503",
    ],
    [
      last({ state: "sending", httpStatus: null }),
      "Last delivery: sending · Fri 25 Dec, 08:00",
    ],
    [
      last({ state: "cancelled", httpStatus: null }),
      "Last delivery: cancelled · Fri 25 Dec, 08:00",
    ],
  ])("reads %o", (delivery, text) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AT);
    load([], [hook()], [{ endpointId: "e1", last: delivery }]);
    render(<AdminApiAccess />);
    expect(screen.getByText(text)).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("does not claim 'none yet' for an endpoint older than the records", () => {
    load(
      [],
      [hook({ createdAt: Date.now() - 31 * DAY })],
      [{ endpointId: "e1", last: null }]
    );
    render(<AdminApiAccess />);
    expect(
      screen.getByText("No deliveries in the last 30 days")
    ).toBeInTheDocument();
  });
});

describe("AdminApiAccess new key", () => {
  it("shows the key once and keeps it nowhere else", async () => {
    render(<AdminApiAccess />);
    click("New key");
    type("Name", "  Dealer  ");
    click("Create key");

    const dialog = await screen.findByRole("dialog", {
      name: "API key created",
    });
    expect(createKey).toHaveBeenCalledWith({ name: "Dealer" });
    expect(within(dialog).getByText(KEY)).toBeInTheDocument();
    expect(persisted()).not.toContain(KEY);

    // Only Done closes it: a stray Escape would lose the key for good.
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByText(KEY)).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Close" })
    ).not.toBeInTheDocument();

    click("Done");
    expect(screen.queryByText(KEY)).not.toBeInTheDocument();
    expect(persisted()).not.toContain(KEY);
    expect(JSON.stringify(logs)).not.toContain(KEY);
  });

  it("copies the key, and says so when it cannot", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<AdminApiAccess />);
    click("New key");
    type("Name", "Dealer");
    click("Create key");
    await screen.findByText(KEY);

    click("Copy");
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Copied");
    });
    expect(writeText).toHaveBeenCalledWith(KEY);

    writeText.mockRejectedValueOnce(new Error("denied"));
    click("Copy");
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Couldn't copy. Select the text instead.",
        "error"
      );
    });
    expect(JSON.stringify(showToast.mock.calls)).not.toContain(KEY);
    vi.unstubAllGlobals();
  });

  it("needs a name", () => {
    render(<AdminApiAccess />);
    click("New key");
    type("Name", "   ");
    click("Create key");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name.");
    expect(createKey).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and keeps the name", async () => {
    createKey.mockRejectedValue(
      new ConvexError("The limit is 50 active keys. Revoke one first.")
    );
    render(<AdminApiAccess />);
    click("New key");
    type("Name", "Dealer");
    click("Create key");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The limit is 50 active keys. Revoke one first."
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Dealer");
  });

  it("does not show a server error's internals", async () => {
    createKey.mockRejectedValue(new Error("[CONVEX A(x)] Server Error stack"));
    render(<AdminApiAccess />);
    click("New key");
    type("Name", "Dealer");
    click("Create key");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Check the list before trying again."
    );
  });

  it("sends one request however often it is submitted", () => {
    createKey.mockReturnValue(new Promise(() => undefined));
    render(<AdminApiAccess />);
    click("New key");
    type("Name", "Dealer");
    const form = screen.getByLabelText("Name").closest("form");
    if (!form) throw new Error("no form");
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(createKey).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });
});

describe("AdminApiAccess new webhook", () => {
  const open = () => {
    render(<AdminApiAccess />);
    click("Add webhook");
    return screen.getByRole("dialog", { name: "Add webhook" });
  };
  const submit = (dialog: HTMLElement) => {
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add webhook" })
    );
  };

  it("checks the URL and the events before sending", () => {
    const dialog = open();
    type("URL", "http://192.168.1.20/hook");
    submit(dialog);
    expect(screen.getByText("The URL must use https.")).toBeInTheDocument();
    expect(screen.getByText("Choose at least one event.")).toBeInTheDocument();
    expect(createHook).not.toHaveBeenCalled();
  });

  it("shows the signing secret once and keeps it nowhere else", async () => {
    const dialog = open();
    type("URL", " https://erp.example.com/hook ");
    fireEvent.click(screen.getByLabelText("Payment confirmed"));
    fireEvent.click(screen.getByLabelText("Sale published"));
    submit(dialog);

    await screen.findByRole("dialog", { name: "Signing secret" });
    expect(createHook).toHaveBeenCalledWith({
      url: "https://erp.example.com/hook",
      events: ["sale.published", "payment.confirmed"],
    });
    expect(screen.getByText(SECRET)).toBeInTheDocument();
    click("Done");
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument();
    expect(persisted()).not.toContain(SECRET);
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });
});

describe("AdminApiAccess revoke", () => {
  it("confirms before revoking a key", async () => {
    render(<AdminApiAccess />);
    click("Revoke Partner feed");
    const dialog = screen.getByRole("dialog", {
      name: "Revoke “Partner feed”?",
    });
    expect(revokeKey).not.toHaveBeenCalled();
    click("Cancel");
    expect(revokeKey).not.toHaveBeenCalled();
    expect(dialog).not.toBeInTheDocument();

    click("Revoke Partner feed");
    click("Revoke key");
    await waitFor(() => {
      expect(revokeKey).toHaveBeenCalledWith({ keyId: "k1" });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(showToast).toHaveBeenCalledWith("Key revoked");
  });

  it("confirms a webhook revoke and stays open if it fails", async () => {
    revokeHook.mockRejectedValue(new ConvexError("Endpoint not found."));
    render(<AdminApiAccess />);
    click("Revoke https://partner.example.co.za/hooks");
    expect(screen.getByText("partner.example.co.za/hooks")).toBeInTheDocument();
    click("Revoke webhook");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Endpoint not found."
    );
    expect(revokeHook).toHaveBeenCalledWith({ endpointId: "e1" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

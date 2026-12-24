import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { expectNoA11yViolations } from "@/test/axe";

import { AccountMenu, NotificationBell } from "./HeaderMenus";

const menus = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock("./loadMenus", () => ({
  loadMenus: (): unknown => menus.load() as unknown,
}));
vi.mock("convex/react", () => ({
  useQuery: () => ({ count: 3, capped: false }),
}));
vi.mock("convex/_generated/api", () => ({
  api: { notifications: { getUnreadCount: "notifications:getUnreadCount" } },
}));

interface Handover {
  open: boolean;
  focus: boolean;
}

/**
 * A stand-in for a loaded menu that shows what it was handed.
 *
 * @param name - Which menu it stands for
 * @returns The component
 */
function fake(name: string) {
  return function FakeMenu({ handover }: { handover?: Handover }) {
    return (
      <button type="button">
        {`${name} loaded open=${String(handover?.open)} focus=${String(handover?.focus)}`}
      </button>
    );
  };
}
const loadedModule = {
  UserDropdown: fake("account"),
  NotificationDropdown: fake("bell"),
};

/**
 * A promise the test settles by hand.
 *
 * @returns The promise with its two settlers
 */
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function Where() {
  const navigate = useNavigate();
  return (
    <>
      <output>{useLocation().pathname}</output>
      <button
        type="button"
        onClick={() => {
          void navigate("/elsewhere");
        }}
      >
        go elsewhere
      </button>
      <button
        type="button"
        onClick={() => {
          void navigate(-1);
        }}
      >
        go back
      </button>
    </>
  );
}

const props = {
  userData: { name: "John Doe", email: "john@example.com", id: "1" },
  isLoadingProfile: false,
  isVerified: true,
  kycStatus: "verified",
  role: "buyer",
  onSignOut: vi.fn(),
};

function renderMenus() {
  return render(
    <MemoryRouter>
      <NotificationBell />
      <AccountMenu {...props} />
      <Where />
    </MemoryRouter>
  );
}

const bell = () =>
  screen.getByRole("button", { name: "Notifications, 3 unread" });
const account = () => screen.getByRole("button", { name: /account menu/i });
const path = () => screen.getByRole("status").textContent;

describe("HeaderMenus", () => {
  let load: ReturnType<typeof deferred>;

  beforeEach(() => {
    load = deferred();
    // A new function identity per test would still share the module cache,
    // so the cache is keyed on what `load` returns.
    menus.load.mockReset().mockReturnValue(load.promise);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("shows both triggers, with the unread count, before the menus load", async () => {
    renderMenus();
    expect(bell()).toHaveAttribute("aria-haspopup", "dialog");
    expect(bell()).toHaveAttribute("aria-expanded", "false");
    expect(account()).toHaveAttribute("aria-expanded", "false");
    await expectNoA11yViolations();
  });

  it("opens the menu that was tapped while it was loading", async () => {
    renderMenus();
    fireEvent.click(account());
    expect(account()).toHaveAttribute("aria-busy", "true");
    await act(async () => {
      load.resolve(loadedModule);
      await load.promise;
    });
    expect(
      screen.getByRole("button", {
        name: "account loaded open=true focus=false",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "bell loaded open=false focus=false" })
    ).toBeInTheDocument();
  });

  it("keeps keyboard focus on the trigger when the menu arrives", async () => {
    renderMenus();
    bell().focus();
    await act(async () => {
      load.resolve(loadedModule);
      await load.promise;
    });
    expect(
      screen.getByRole("button", { name: "bell loaded open=false focus=true" })
    ).toBeInTheDocument();
  });

  it("forgets a tap when the page has changed since", async () => {
    renderMenus();
    fireEvent.click(bell());
    fireEvent.click(screen.getByRole("button", { name: "go elsewhere" }));
    await act(async () => {
      load.resolve(loadedModule);
      await load.promise;
    });
    expect(
      screen.getByRole("button", { name: "bell loaded open=false focus=false" })
    ).toBeInTheDocument();
  });

  it.each([
    ["account", account, "/account"],
    ["bell", bell, "/notifications"],
  ])(
    "goes to the %s page for a tap still waiting when the load fails",
    async (_name, trigger, target) => {
      renderMenus();
      fireEvent.click(trigger());
      await act(async () => {
        load.reject(new Error("Failed to fetch dynamically imported module"));
        await load.promise.catch(() => undefined);
      });
      expect(path()).toBe(target);
    }
  );

  /** Fails the load in flight, and lets the next call make a new one. */
  async function failLoad() {
    const failing = load;
    load = deferred();
    menus.load.mockReturnValue(load.promise);
    await act(async () => {
      failing.reject(new Error("offline"));
      await failing.promise.catch(() => undefined);
    });
  }

  it("retries on a tap after a failed load, and opens the menu", async () => {
    renderMenus();
    await failLoad();
    expect(path()).toBe("/");
    fireEvent.click(account());
    expect(path()).toBe("/");
    expect(account()).toHaveAttribute("aria-busy", "true");
    await act(async () => {
      load.resolve(loadedModule);
      await load.promise;
    });
    expect(
      screen.getByRole("button", {
        name: "account loaded open=true focus=false",
      })
    ).toBeInTheDocument();
  });

  it("goes to the page when the retry fails too", async () => {
    renderMenus();
    await failLoad();
    fireEvent.click(bell());
    await failLoad();
    expect(path()).toBe("/notifications");
  });

  it("goes to the page at once when offline after a failure", async () => {
    renderMenus();
    await failLoad();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fireEvent.click(account());
    expect(path()).toBe("/account");
  });

  it.each([
    [
      "ArrowDown",
      () => {
        fireEvent.keyDown(account(), { key: "ArrowDown" });
      },
    ],
    [
      "pointer down",
      () => {
        fireEvent.pointerDown(account(), { button: 0 });
      },
    ],
  ])("counts %s as a tap", (_name, press) => {
    renderMenus();
    press();
    expect(account()).toHaveAttribute("aria-busy", "true");
    expect(account()).toHaveAttribute("aria-expanded", "true");
  });

  it("drops a pointer down that turns into a scroll", () => {
    renderMenus();
    fireEvent.pointerDown(account(), { button: 0 });
    fireEvent.pointerCancel(account());
    expect(account()).toHaveAttribute("aria-busy", "false");
  });

  it("says the account button opens a menu, or a dialog on a phone", () => {
    const { unmount } = renderMenus();
    expect(account()).toHaveAttribute("aria-haspopup", "menu");
    unmount();
    const original = window.matchMedia;
    window.matchMedia = vi.fn((query: string) =>
      Object.assign(original(query), { matches: true })
    );
    try {
      renderMenus();
      expect(account()).toHaveAttribute("aria-haspopup", "dialog");
    } finally {
      window.matchMedia = original;
    }
  });

  it("does not open a tapped menu after leaving the page and coming back", async () => {
    renderMenus();
    fireEvent.click(bell());
    fireEvent.click(screen.getByRole("button", { name: "go elsewhere" }));
    fireEvent.click(screen.getByRole("button", { name: "go back" }));
    await act(async () => {
      load.resolve(loadedModule);
      await load.promise;
    });
    expect(
      screen.getByRole("button", { name: "bell loaded open=false focus=false" })
    ).toBeInTheDocument();
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NotificationDropdown } from "@/components/NotificationDropdown";

import type { MenuHandover } from "./menuHandover";
import { UserDropdown } from "./UserDropdown";

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => vi.fn(),
}));

const originalMatchMedia = window.matchMedia;

/**
 * Makes the media queries answer as a phone or a desktop would.
 *
 * @param phone - Whether to answer as a phone
 */
function setWidth(phone: boolean) {
  window.matchMedia = vi.fn((query: string) =>
    Object.assign(originalMatchMedia(query), {
      matches: query.includes("max-width") ? phone : !phone,
    })
  );
}

function Navigator() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => void navigate("/elsewhere")}>
        go elsewhere
      </button>
      <button type="button" onClick={() => void navigate(-1)}>
        go back
      </button>
    </>
  );
}

const account = (handover: MenuHandover) => (
  <UserDropdown
    userData={{ name: "John Doe", email: "john@example.com" }}
    isLoadingProfile={false}
    isVerified
    kycStatus="verified"
    role="buyer"
    onSignOut={vi.fn()}
    handover={handover}
  />
);
const bell = (handover: MenuHandover) => (
  <NotificationDropdown handover={handover} />
);

const MENUS = [
  ["account", account, /account menu/i],
  ["bell", bell, /^Notifications/],
] as const;

describe("a menu that replaces its stand-in", () => {
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  const show = (element: React.ReactElement) =>
    render(
      <MemoryRouter initialEntries={["/"]}>
        {element}
        <Navigator />
      </MemoryRouter>
    );

  describe.each([
    ["phone", true],
    ["desktop", false],
  ])("on a %s", (_width, phone) => {
    const role = (name: string) =>
      phone || name === "bell" ? "dialog" : "menu";

    it.each(MENUS)(
      "opens the %s menu when its stand-in was tapped, and returns focus to the button",
      async (name, element, label) => {
        setWidth(phone);
        show(element({ open: true, focus: false }));
        const trigger = screen.getByRole("button", { name: label });
        const menu = await screen.findByRole(role(name));
        fireEvent.keyDown(menu, { key: "Escape" });
        await vi.waitFor(() => {
          expect(screen.queryByRole(role(name))).not.toBeInTheDocument();
          expect(trigger).toHaveFocus();
        });
      }
    );

    it.each(MENUS)(
      "focuses the %s button that had focus, without opening",
      (name, element, label) => {
        setWidth(phone);
        show(element({ open: false, focus: true }));
        expect(screen.getByRole("button", { name: label })).toHaveFocus();
        expect(screen.queryByRole(role(name))).not.toBeInTheDocument();
      }
    );
  });

  it("closes the desktop account menu on a route change, and Back leaves it closed", async () => {
    setWidth(false);
    show(account({ open: true, focus: false }));
    await screen.findByRole("menu");
    // The open menu hides the rest of the page from roles, so query by text.
    fireEvent.click(screen.getByText("go elsewhere"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("go back"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

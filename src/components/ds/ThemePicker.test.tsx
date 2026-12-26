import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setThemePreference, THEME_STORAGE_KEY } from "@/lib/theme";

import { ThemeMenuItems, ThemePicker } from "./ThemePicker";

const root = document.documentElement;

afterEach(() => {
  setThemePreference("system");
  localStorage.clear();
});

describe("ThemePicker", () => {
  it("is a named radio group with Device chosen by default", () => {
    render(<ThemePicker />);
    expect(
      screen.getByRole("radiogroup", { name: "Theme" })
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Device" })).toBeChecked();
    for (const name of ["Device", "Light", "Dark"]) {
      // 44px at every width: a tablet is a touch screen too.
      expect(screen.getByRole("radio", { name })).toHaveClass(
        "min-h-11",
        "md:min-h-11"
      );
    }
  });

  it("applies a clicked choice", () => {
    render(<ThemePicker />);
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(root).toHaveClass("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("moves the choice with the arrow keys", () => {
    render(<ThemePicker />);
    const device = screen.getByRole("radio", { name: "Device" });
    device.focus();
    fireEvent.keyDown(device, { key: "ArrowRight" });
    const light = screen.getByRole("radio", { name: "Light" });
    expect(light).toHaveFocus();
    expect(light).toBeChecked();
  });

  it("keeps two pickers on the page in step", () => {
    render(
      <>
        <ThemePicker />
        <ThemePicker />
      </>
    );
    act(() => {
      setThemePreference("light");
    });
    for (const radio of screen.getAllByRole("radio", { name: "Light" })) {
      expect(radio).toBeChecked();
    }
  });
});

describe("ThemeMenuItems", () => {
  const renderMenu = () => {
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Account</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Help</DropdownMenuItem>
          <ThemeMenuItems />
        </DropdownMenuContent>
      </DropdownMenu>
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Account" }), {
      key: "Enter",
    });
  };

  it("offers the three choices as menu radio items", () => {
    renderMenu();
    expect(screen.getByRole("group", { name: "Theme" })).toBeInTheDocument();
    expect(
      screen.getAllByRole("menuitemradio").map((item) => item.textContent)
    ).toEqual(["Device", "Light", "Dark"]);
    expect(screen.getByRole("menuitemradio", { name: "Device" })).toBeChecked();
  });

  it("applies a choice and leaves the menu open", () => {
    renderMenu();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }));
    expect(root).toHaveClass("dark");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Dark" })).toBeChecked();
  });

  it("is reached and chosen with the keyboard", async () => {
    renderMenu();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
    const dark = screen.getByRole("menuitemradio", { name: "Dark" });
    // Radix moves menu focus on a timer.
    await waitFor(() => {
      expect(dark).toHaveFocus();
    });
    fireEvent.keyDown(dark, { key: "Enter" });
    expect(root).toHaveClass("dark");
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { countPanelId, countTabId } from "@/lib/countTabs";

import { CountTabs } from "./CountTabs";

const TABS = [
  { value: "all", label: "All", count: 11 },
  { value: "todo", label: "To do", count: 3 },
  { value: "closed", label: "Closed", count: "1000+" },
] as const;

describe("CountTabs", () => {
  it("renders a tablist with counts and ties the selected tab to its panel", () => {
    render(
      <CountTabs
        tabs={TABS}
        value="todo"
        onChange={vi.fn()}
        label="My listings"
        idPrefix="ml"
        countNoun="lots"
        filled
        inlineFromLg
      />
    );
    expect(screen.getByRole("tablist", { name: "My listings" })).toHaveClass(
      "lg:auto-cols-max"
    );
    const todo = screen.getByRole("tab", { name: /^To do/ });
    expect(todo).toHaveAttribute("aria-selected", "true");
    expect(todo).toHaveAttribute("id", countTabId("ml", "todo"));
    expect(todo).toHaveAttribute("aria-controls", countPanelId("ml", "todo"));
    expect(todo).toHaveAttribute("tabindex", "0");
    expect(todo).toHaveClass("bg-primary-soft");
    const all = screen.getByRole("tab", { name: /^All/ });
    expect(all).toHaveAttribute("tabindex", "-1");
    expect(all).not.toHaveAttribute("aria-controls");
    expect(screen.getByText("1000+")).toBeInTheDocument();
    expect(todo).toHaveTextContent("To do3 lots");
  });

  it("selects on click and moves with the arrow, Home and End keys", () => {
    const onChange = vi.fn();
    render(
      <CountTabs
        tabs={TABS}
        value="all"
        onChange={onChange}
        label="Tabs"
        idPrefix="t"
      />
    );
    const all = screen.getByRole("tab", { name: /^All/ });
    fireEvent.click(screen.getByRole("tab", { name: /^Closed/ }));
    expect(onChange).toHaveBeenLastCalledWith("closed");
    fireEvent.keyDown(all, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("todo");
    fireEvent.keyDown(all, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("closed");
    fireEvent.keyDown(all, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("closed");
    fireEvent.keyDown(all, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("all");
    const calls = onChange.mock.calls.length;
    fireEvent.keyDown(all, { key: "a" });
    expect(onChange).toHaveBeenCalledTimes(calls);
    const closed = screen.getByRole("tab", { name: /^Closed/ });
    fireEvent.keyDown(closed, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("all");
    expect(all).not.toHaveClass("bg-primary-soft");
  });
});

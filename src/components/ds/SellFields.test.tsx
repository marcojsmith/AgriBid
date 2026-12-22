import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CheckRow } from "./CheckRow";
import { ReadOnlyRow } from "./ReadOnlyRow";
import { SegmentedField } from "./SegmentedField";
import { SelectField } from "./SelectField";

const DRIVES = [
  { value: "2wd", label: "2WD" },
  { value: "4wd", label: "4WD" },
  { value: "tracks", label: "Tracks" },
] as const;

describe("SegmentedField", () => {
  it("is a labelled radiogroup with the choice filled", () => {
    const onChange = vi.fn();
    render(
      <SegmentedField
        label="Drive"
        optional
        options={DRIVES}
        value="4wd"
        onChange={onChange}
      />
    );
    const group = screen.getByRole("radiogroup", { name: "Drive optional" });
    expect(group).toBeInTheDocument();
    const fourWd = screen.getByRole("radio", { name: "4WD" });
    expect(fourWd).toHaveAttribute("aria-checked", "true");
    expect(fourWd).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("radio", { name: "2WD" })).toHaveAttribute(
      "tabindex",
      "-1"
    );
    fireEvent.click(screen.getByRole("radio", { name: "Tracks" }));
    expect(onChange).toHaveBeenLastCalledWith("tracks");
  });

  it("moves with the arrow keys and lets the first take focus when empty", () => {
    const onChange = vi.fn();
    render(
      <SegmentedField
        label="Drive"
        options={DRIVES}
        value={undefined}
        onChange={onChange}
      />
    );
    const first = screen.getByRole("radio", { name: "2WD" });
    expect(first).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("tracks");
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(onChange).toHaveBeenLastCalledWith("4wd");
    fireEvent.keyDown(first, { key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe("clearing an optional choice", () => {
  it("clears a segmented choice pressed again, only when clearable", () => {
    const onChange = vi.fn();
    const onClear = vi.fn();
    const { rerender } = render(
      <SegmentedField
        label="Drive"
        options={DRIVES}
        value="4wd"
        onChange={onChange}
        onClear={onClear}
      />
    );
    const chosen = screen.getByRole("radio", { name: "4WD" });
    // Space or Enter on the chosen button (detail 0) keeps it.
    fireEvent.click(chosen);
    expect(onClear).not.toHaveBeenCalled();
    fireEvent.click(chosen, { detail: 1 });
    fireEvent.keyDown(chosen, { key: "Delete" });
    fireEvent.keyDown(chosen, { key: "Backspace" });
    expect(onClear).toHaveBeenCalledTimes(3);
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <SegmentedField
        label="Drive"
        options={DRIVES}
        value="4wd"
        onChange={onChange}
      />
    );
    fireEvent.click(screen.getByRole("radio", { name: "4WD" }));
    expect(onChange).toHaveBeenCalledWith("4wd");
  });

  it("lets an optional select go back to nothing, a required one not", () => {
    const props = {
      id: "gearbox",
      label: "Gearbox",
      value: "a",
      onChange: vi.fn(),
      options: [{ value: "a", label: "CVT" }],
      placeholder: "Choose",
    };
    const { rerender } = render(<SelectField {...props} optional />);
    expect(screen.getByRole("option", { name: "Choose" })).toBeEnabled();
    rerender(<SelectField {...props} />);
    expect(screen.getByRole("option", { name: "Choose" })).toBeDisabled();
  });
});

describe("SelectField", () => {
  it("shows the placeholder, the options and passes the choice on", () => {
    const onChange = vi.fn();
    render(
      <SelectField
        id="type"
        label="Type"
        value=""
        onChange={onChange}
        options={[{ value: "c1", label: "Tractors" }]}
        placeholder="Choose the type"
        optional
      />
    );
    const select = screen.getByLabelText("Type optional");
    expect(select).toHaveValue("");
    expect(select).not.toHaveAttribute("aria-describedby");
    fireEvent.change(select, { target: { value: "c1" } });
    expect(onChange).toHaveBeenCalledWith("c1");
  });

  it("announces an error", () => {
    render(
      <SelectField
        id="type"
        label="Type"
        value="c1"
        onChange={vi.fn()}
        options={[{ value: "c1", label: "Tractors" }]}
        placeholder="Choose the type"
        error="Choose the machine type."
      />
    );
    const select = screen.getByLabelText("Type");
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAttribute("aria-describedby", "type-error");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose the machine type."
    );
  });
});

describe("CheckRow", () => {
  it("is a checkbox with its label", () => {
    const onChange = vi.fn();
    render(<CheckRow label="Hydraulics work" checked onChange={onChange} />);
    const box = screen.getByRole("checkbox", { name: "Hydraulics work" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});

describe("ReadOnlyRow", () => {
  it("shows the label, value and action", () => {
    render(
      <ReadOnlyRow
        label="Opening bid"
        value="R 400 000"
        action={<button type="button">Edit</button>}
      />
    );
    expect(screen.getByText("Opening bid").tagName).toBe("DT");
    expect(screen.getByText("R 400 000").tagName).toBe("DD");
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });
});

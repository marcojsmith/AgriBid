import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetStepFocus, useStepFocus } from "./useStepFocus";

/**
 * A step with its own heading, as every registration page has.
 *
 * @param props - Component props
 * @param props.name - The heading text
 * @param props.next - Where "Next" goes
 * @returns The step
 */
function Step({ name, next }: { name: string; next: string }) {
  const heading = useStepFocus();
  const navigate = useNavigate();
  const [count, setCount] = useState(0);
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        {name}
      </h1>
      <button
        type="button"
        onClick={() => {
          setCount(count + 1);
        }}
      >
        Change data {count}
      </button>
      <button type="button" onClick={() => void navigate(next)}>
        Next
      </button>
    </>
  );
}

const renderSteps = () =>
  render(
    <MemoryRouter initialEntries={["/one"]}>
      <Routes>
        <Route path="/one" element={<Step key="1" name="One" next="/two" />} />
        <Route path="/two" element={<Step key="2" name="Two" next="/one" />} />
      </Routes>
    </MemoryRouter>
  );

describe("useStepFocus", () => {
  const scrollTo = vi.fn();

  beforeEach(() => {
    resetStepFocus();
    scrollTo.mockClear();
    vi.stubGlobal("scrollTo", scrollTo);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("leaves focus alone on the first step and when its data changes", () => {
    renderSteps();
    fireEvent.click(screen.getByRole("button", { name: "Change data 0" }));
    expect(document.body).toHaveFocus();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("scrolls up and focuses the new heading when the step changes", () => {
    renderSteps();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Two" })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });
});

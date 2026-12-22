import { describe, expect, it } from "vitest";

import { lotTitle, lotTitleWithYear } from "./lotTitle";

describe("lotTitle", () => {
  it("joins make and model when the model is known", () => {
    expect(lotTitle({ make: "New Holland", model: "8030", title: "x" })).toBe(
      "New Holland 8030"
    );
  });

  it("falls back to the lot title, then the make", () => {
    expect(
      lotTitle({ make: "Other", model: " ", title: "3 disc plough" })
    ).toBe("3 disc plough");
    expect(lotTitle({ make: "Other", model: "", title: " " })).toBe("Other");
    expect(lotTitle({ make: "Other", model: "" })).toBe("Other");
  });
});

describe("lotTitle without a model", () => {
  it("puts the make in front of a title that does not name it", () => {
    expect(lotTitle({ make: "John Deere", model: "", title: "Tractor" })).toBe(
      "John Deere Tractor"
    );
  });

  it("does not repeat a make the title already names", () => {
    expect(
      lotTitle({ make: "John Deere", model: "", title: "john deere tractor" })
    ).toBe("john deere tractor");
    expect(
      lotTitle({ make: "Case IH", model: "", title: "Case tractor" })
    ).toBe("Case tractor");
  });

  it("never prefixes a placeholder make", () => {
    for (const make of ["Other", "Unknown", "N/A", ""]) {
      expect(lotTitle({ make, model: "", title: "Tractor" })).toBe("Tractor");
    }
  });
});

describe("lotTitle compares whole words", () => {
  it.each([
    ["New Holland", "", "New tractor", "New Holland New tractor"],
    ["MAN", "", "Manure spreader", "MAN Manure spreader"],
    ["John Deere", "", "Deere 6110 tractor", "Deere 6110 tractor"],
    ["Deutz-Fahr", "", "Deutz Fahr tractor", "Deutz Fahr tractor"],
    ["John Deere", "", "Tractor (John-Deere)", "Tractor (John-Deere)"],
    ["Other", "Boom sprayer", "x", "Boom sprayer"],
  ])("%s / %s / %s", (make, model, title, expected) => {
    expect(lotTitle({ make, model, title })).toBe(expected);
  });
});

describe("lotTitleWithYear", () => {
  it("puts a known year first and drops 0", () => {
    const lot = { make: "John Deere", model: "8370RT", title: "x" };
    expect(lotTitleWithYear({ ...lot, year: 2016 })).toBe(
      "2016 John Deere 8370RT"
    );
    expect(lotTitleWithYear({ ...lot, year: 0 })).toBe("John Deere 8370RT");
  });
});

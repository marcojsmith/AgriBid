import { describe, expect, it } from "vitest";

import {
  CSV_BOM,
  csvDateTime,
  csvLine,
  csvMoney,
  csvNumber,
  csvTextValue,
} from "./csv";

describe("csvLine", () => {
  it("quotes every text field and doubles quotes", () => {
    expect(csvLine(['6" auger, red', "two\nlines"])).toBe(
      '"6"" auger, red","two\nlines"\r\n'
    );
  });

  it("leaves numbers bare, negative ones included, and blanks empty", () => {
    expect(csvLine([csvMoney(-100.5), csvNumber(7), undefined, ""])).toBe(
      "-100.50,7,,\r\n"
    );
  });

  it("writes money to the cent without float noise", () => {
    expect(csvLine([csvMoney(2835.68), csvMoney(0.1 + 0.2), csvMoney(5)])).toBe(
      "2835.68,0.30,5.00\r\n"
    );
  });

  it("starts with a byte order mark for spreadsheets", () => {
    expect(CSV_BOM).toBe("\uFEFF");
  });
});

describe("csvTextValue (formula injection)", () => {
  it.each(["=1+1", "+27", "-2", "@SUM(A1)", "\tx", "\rx", "\nx"])(
    "neutralises a value starting with %j",
    (value) => {
      expect(csvTextValue(value)).toBe(`'${value}`);
    }
  );

  it.each([" =1+1", "   +27", "\u00a0@x", " \t-2"])(
    "neutralises a formula behind leading whitespace in %j",
    (value) => {
      expect(csvTextValue(value).startsWith("'")).toBe(true);
      expect(csvTextValue(value).replaceAll("'", "")).toBe(value);
    }
  );

  it("neutralises a spaced formula after a delimiter", () => {
    expect(csvTextValue("a; =1+1")).toBe("a;' =1+1");
    expect(csvTextValue(" plain; text")).toBe(" plain; text");
  });

  it("neutralises a formula after a delimiter another locale may split on", () => {
    expect(csvTextValue('Tractor;=HYPERLINK("x")')).toBe(
      'Tractor;\'=HYPERLINK("x")'
    );
    expect(csvTextValue("a\t+1\n@b")).toBe("a\t'+1\n'@b");
  });

  it("leaves ordinary text alone", () => {
    for (const value of ["John Deere 6110B", "a=b", "AB-7K3F2", "x@y; z"]) {
      expect(csvTextValue(value)).toBe(value);
    }
  });
});

describe("csvDateTime", () => {
  it("writes the South African date and time", () => {
    expect(csvDateTime(Date.parse("2026-11-30T22:00:00Z"))).toBe(
      "2026-12-01 00:00"
    );
    expect(csvDateTime(Date.parse("2026-11-30T21:59:59Z"))).toBe(
      "2026-11-30 23:59"
    );
  });

  it("is blank when there is no date", () => {
    expect(csvDateTime(undefined)).toBe("");
  });
});

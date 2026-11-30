import { describe, expect, it } from "vitest";

import { encryptPII } from "./encryption";
import {
  addressFromAccount,
  addressKey,
  decryptCollectionAddress,
  encryptCollectionAddress,
  formatCollectionAddress,
  MAX_ADDRESS_LINE_LENGTH,
  MAX_ADDRESS_TOWN_LENGTH,
  normalizeCollectionAddress,
} from "./lotAddress";

const ADDRESS = {
  line: "14 Kerk Street",
  town: "Malmesbury",
  postalCode: "7300",
  province: "western_cape" as const,
};

describe("normalizeCollectionAddress", () => {
  it("trims, collapses spaces and drops an empty postal code", () => {
    expect(
      normalizeCollectionAddress({
        line: "  14   Kerk Street ",
        town: " Malmesbury ",
        postalCode: "  ",
        province: "western_cape",
      })
    ).toEqual({
      line: "14 Kerk Street",
      town: "Malmesbury",
      province: "western_cape",
    });
  });

  it("keeps a valid postal code", () => {
    expect(normalizeCollectionAddress(ADDRESS)).toEqual(ADDRESS);
  });

  it.each([
    [{ line: " " }, "street address"],
    [{ line: "x".repeat(MAX_ADDRESS_LINE_LENGTH + 1) }, "at most"],
    [{ town: "" }, "Enter the town"],
    [{ town: "x".repeat(MAX_ADDRESS_TOWN_LENGTH + 1) }, "at most"],
    [{ postalCode: "73a0" }, "4 digits"],
  ])("rejects %o", (override, message) => {
    expect(() =>
      normalizeCollectionAddress({ ...ADDRESS, ...override })
    ).toThrow(message);
  });
});

describe("encrypt / decrypt", () => {
  it("round-trips and never stores the street in plain text", async () => {
    const encrypted = await encryptCollectionAddress(ADDRESS);
    expect(encrypted).not.toContain("Kerk");
    expect(await decryptCollectionAddress(encrypted)).toEqual(ADDRESS);
  });

  it("returns null for a missing, non-address or unreadable value", async () => {
    expect(await decryptCollectionAddress(undefined)).toBeNull();
    expect(
      await decryptCollectionAddress(await encryptPII("not json"))
    ).toBeNull();
    expect(
      await decryptCollectionAddress(
        await encryptPII(JSON.stringify({ line: "x", town: "y" }))
      )
    ).toBeNull();
    expect(
      await decryptCollectionAddress(
        await encryptPII(JSON.stringify({ ...ADDRESS, postalCode: 7300 }))
      )
    ).toBeNull();
    expect(await decryptCollectionAddress(await encryptPII("null"))).toBeNull();
    // Valid format but a tampered ciphertext: decryption throws, we return null.
    const encrypted = await encryptCollectionAddress(ADDRESS);
    const [iv] = encrypted.split(".");
    expect(
      await decryptCollectionAddress(`${iv}.AAAAAAAAAAAAAAAAAAAAAAAAAAAA`)
    ).toBeNull();
  });
});

describe("formatCollectionAddress", () => {
  it("formats with and without a postal code", () => {
    expect(formatCollectionAddress(ADDRESS)).toBe(
      "14 Kerk Street, Malmesbury 7300, Western Cape"
    );
    expect(
      formatCollectionAddress({
        line: "Farm Rietvlei",
        town: "Ficksburg",
        province: "free_state",
      })
    ).toBe("Farm Rietvlei, Ficksburg, Free State");
  });
});

describe("addressKey", () => {
  it("ignores case, spacing and punctuation", () => {
    expect(addressKey(" 14  Kerk Street, Malmesbury. ")).toBe(
      addressKey("14 kerk street malmesbury")
    );
  });
});

describe("addressFromAccount", () => {
  it("builds an address from the Account text plus the lot's town and province", () => {
    expect(addressFromAccount(" Plot 7 ", " Bon Accord ", "gauteng")).toEqual({
      line: "Plot 7",
      town: "Bon Accord",
      province: "gauteng",
    });
  });

  it.each([
    [undefined, "Bon Accord", "gauteng"],
    ["Plot 7", " ", "gauteng"],
    ["Plot 7", "Bon Accord", undefined],
    ["Plot 7", "Bon Accord", "atlantis"],
  ])(
    "is null when a part is missing (%s, %s, %s)",
    (account, town, province) => {
      expect(addressFromAccount(account, town, province)).toBeNull();
    }
  );
});

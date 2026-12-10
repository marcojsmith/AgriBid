import { describe, expect, it } from "vitest";

import {
  formatAuditAdmin,
  formatAuditTarget,
  humaniseAuditText,
  shortenAuditId,
} from "./auditLog";

describe("humaniseAuditText", () => {
  it.each([
    ["UPDATE_SETTING", "Update setting"],
    ["weekly_reset", "Weekly reset"],
    ["auction_early_closure", "Auction early closure"],
    ["auction-early-closure", "Auction early closure"],
    ["SELLER_PAYOUT_PAID", "Seller payout paid"],
    ["DEPOSIT_RECEIVED", "Deposit received"],
    ["KYC_APPROVED", "KYC approved"],
    ["VIEW_REGISTRATION_DETAILS", "View registration details"],
    ["  ", ""],
    ["", ""],
  ])("shows %s as %s", (raw, shown) => {
    expect(humaniseAuditText(raw)).toBe(shown);
  });
});

describe("shortenAuditId", () => {
  it("keeps a short id whole", () => {
    expect(shortenAuditId("admin-123")).toEqual({ text: "admin-123" });
  });

  it("shortens a long id and keeps the full value", () => {
    expect(shortenAuditId("user_11112222abcd")).toEqual({
      text: "user_111…abcd",
      full: "user_11112222abcd",
    });
  });
});

describe("formatAuditAdmin", () => {
  const me = { userId: "user_11112222abcd", name: "Marco Smith" };

  it("shows the signed-in admin by name", () => {
    expect(formatAuditAdmin("user_11112222abcd", me)).toEqual({
      text: "Marco Smith",
      full: "user_11112222abcd",
    });
  });

  it("recognises the profile document id when no user id is available", () => {
    expect(
      formatAuditAdmin("profile-123", {
        _id: "profile-123",
        name: "Marco Smith",
      })
    ).toEqual({ text: "Marco Smith", full: "profile-123" });
  });

  it("falls back to the id when the admin has no name", () => {
    expect(
      formatAuditAdmin("user_11112222abcd", { userId: me.userId })
    ).toEqual({ text: "user_111…abcd", full: "user_11112222abcd" });
  });

  it("falls back to the id for another admin", () => {
    expect(formatAuditAdmin("user_other0000000000", me).text).toBe(
      "user_oth…0000"
    );
  });

  it("falls back to the id when nobody is signed in", () => {
    expect(formatAuditAdmin("admin-1", null)).toEqual({ text: "admin-1" });
  });

  it("names the backend placeholders", () => {
    expect(formatAuditAdmin("SYSTEM", me)).toEqual({ text: "System" });
    expect(formatAuditAdmin("UNAUTHENTICATED")).toEqual({
      text: "Not signed in",
    });
  });
});

describe("formatAuditTarget", () => {
  it("hides the empty database target of system rows", () => {
    expect(formatAuditTarget("database", undefined)).toBeNull();
    expect(formatAuditTarget("database", "")).toBeNull();
    expect(formatAuditTarget(undefined, undefined)).toBeNull();
    expect(formatAuditTarget("", "  ")).toBeNull();
  });

  it("shows a type with no id", () => {
    expect(formatAuditTarget("settings", undefined)).toEqual({
      type: "Settings",
      id: null,
    });
  });

  it("shows an id with no type", () => {
    expect(formatAuditTarget(undefined, "abc")).toEqual({
      type: null,
      id: { text: "abc" },
    });
  });

  it("shows type and shortened id together", () => {
    expect(formatAuditTarget("lot", "k57aaaabbbbccccdddd")).toEqual({
      type: "Lot",
      id: { text: "k57aaaab…dddd", full: "k57aaaabbbbccccdddd" },
    });
  });

  it("keeps an id on a database row", () => {
    expect(formatAuditTarget("database", "weekly")?.id).toEqual({
      text: "weekly",
    });
  });
});

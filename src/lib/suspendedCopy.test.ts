import { describe, expect, it } from "vitest";

import { accountBanner, registrationSummary } from "./account";
import { registrationSticky } from "./lotPage";
import { registrationBanner } from "./myBids";
import { buildStatusBanners } from "./registrationCopy";

const SUSPENDED = { kind: "suspended" } as const;

describe("what a suspended buyer is told", () => {
  const registration = {
    eligibility: SUSPENDED,
  } as Parameters<typeof buildStatusBanners>[0];

  it("Account: a banner to Help and the Registration row", () => {
    expect(accountBanner({ summary: undefined, registration, now: 0 })).toEqual(
      {
        kind: "warn",
        text: "Your account is suspended. You can't bid or send lots.",
        label: "Contact us",
        to: "/support",
      }
    );
    expect(registrationSummary(SUSPENDED)).toBe("Account suspended");
  });

  it("My bids and the registration status page", () => {
    expect(registrationBanner(SUSPENDED)).toMatchObject({
      text: "Your account is suspended. You can't bid.",
      to: "/support",
    });
    expect(buildStatusBanners(registration)).toEqual([
      {
        kind: "warn",
        text: "Your account is suspended. You can't bid or send lots.",
      },
    ]);
  });

  it("the lot page's sticky bar", () => {
    expect(registrationSticky(SUSPENDED)).toMatchObject({
      title: "Account suspended",
      cta: "Help",
    });
  });
});

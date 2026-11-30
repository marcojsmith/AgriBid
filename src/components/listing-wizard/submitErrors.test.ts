import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";

import { explainSubmitError } from "./submitErrors";

describe("explainSubmitError", () => {
  it.each([
    ["Add the missing photos: Tyres.", { step: 3 }],
    ["At least 8 photos are required (you have 5)", { step: 3 }],
    ["Photos must be uploaded through AgriBid.", { step: 3 }],
    ["Choose the machine type.", { step: 1 }],
    ["Enter the make, for example John Deere.", { step: 1 }],
    ["Enter the model.", { step: 1 }],
    ["The year can't be in the future.", { step: 0 }],
    ["Enter the hours on the meter.", { step: 0 }],
    ["Enter an opening bid above zero.", { step: 4 }],
    ["Reserve can't be lower than the opening bid.", { step: 4 }],
    ["Add where the machine stands.", { inAccount: true }],
  ])("sends %s to the place it is fixed", (message, where) => {
    expect(explainSubmitError(new ConvexError(message))).toEqual({
      message,
      ...where,
    });
  });

  it("sends the seller-details gate to Account with its message", () => {
    const error = new ConvexError({
      code: "SELLER_DETAILS_REQUIRED",
      message: "Verify your ID before you send a lot.",
      missing: ["idVerified"],
    });
    expect(explainSubmitError(error)).toEqual({
      message: "Verify your ID before you send a lot.",
      inAccount: true,
    });
  });

  it("leaves unexpected errors to the normal error handler", () => {
    expect(explainSubmitError(new Error("Network down"))).toBeNull();
    expect(explainSubmitError("boom")).toBeNull();
    expect(
      explainSubmitError(new ConvexError("Something else went wrong"))
    ).toBeNull();
  });
});

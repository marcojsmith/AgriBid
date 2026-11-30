import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";

import { explainSubmitError } from "./submitErrors";

describe("explainSubmitError", () => {
  it.each([
    ["Add the missing photos: Tyres.", { step: 1 }],
    ["At least 8 photos are required (you have 5)", { step: 1 }],
    ["Photos must be uploaded through AgriBid.", { step: 1 }],
    ["Cold start video must be a video file", { step: 1 }],
    ["Choose the machine type.", { step: 2 }],
    ["Enter the make, for example John Deere.", { step: 2 }],
    ["Enter the model.", { step: 2 }],
    ["The year can't be in the future.", { step: 2 }],
    ["Enter the hours on the meter.", { step: 2 }],
    ["Add where the machine stands.", { step: 2 }],
    [
      "We couldn't read where this machine stands. Choose the collection address again, then send it.",
      { step: 2 },
    ],
    ["Enter an opening bid above zero.", { step: 3 }],
    ["Reserve can't be lower than the opening bid.", { step: 3 }],
  ])("sends %s to the place it is fixed", (message, where) => {
    expect(explainSubmitError(new ConvexError(message))).toEqual({
      message,
      ...where,
    });
  });

  it("sends the seller-details gate to Review with its message", () => {
    const error = new ConvexError({
      code: "SELLER_DETAILS_REQUIRED",
      message: "Verify your ID before you send a lot.",
      missing: ["idVerified"],
    });
    expect(explainSubmitError(error)).toEqual({
      message: "Verify your ID before you send a lot.",
      step: 4,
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

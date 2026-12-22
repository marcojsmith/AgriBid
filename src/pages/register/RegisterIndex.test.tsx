import { fireEvent, screen } from "@testing-library/react";
import { api } from "convex/_generated/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

import RegisterIndex from "./RegisterIndex";
import {
  makeDoc,
  makeRegistration,
  mutationMock,
  renderAt,
  SA_DETAILS,
  resetConvexState,
  setQuery,
} from "./testing";

vi.mock("convex/react", async () => {
  const t = await import("./testing");
  return { useQuery: t.mockUseQuery, useMutation: t.mockUseMutation };
});

const ELIGIBILITIES = [
  [{ kind: "incomplete", step: 2, totalSteps: 3 }, "/register/id"],
  [{ kind: "incomplete", step: 3, totalSteps: 4 }, "/register/address"],
  [{ kind: "under_review", depositReceived: false }, "/register/status"],
  [{ kind: "needs_replacing", count: 1 }, "/register/status"],
  [{ kind: "deposit_due", amount: 5000 }, "/register/status"],
  [{ kind: "refund_requested" }, "/register/status"],
  [{ kind: "ok" }, "/register/status"],
] as const;

/**
 * A buyer who saved their details and stopped.
 *
 * @returns The registration
 */
const begun = () =>
  makeRegistration({
    eligibility: { kind: "incomplete", step: 2, totalSteps: 4 },
    details: SA_DETAILS,
  });

/**
 * Renders `/register`.
 *
 * @param entry - The URL
 * @returns Nothing
 */
const renderIndex = (entry = "/register") => {
  renderAt(<RegisterIndex />, "/register", entry);
};

const remember = () => mutationMock(api.registration.rememberMyRegistrationLot);

describe("RegisterIndex", () => {
  beforeEach(() => {
    resetConvexState();
  });

  it.each(ELIGIBILITIES)("sends %j to %s", (eligibility, expected) => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({ eligibility })
    );
    renderAt(<RegisterIndex />, "/register", "/register");
    expect(screen.getByTestId("loc")).toHaveTextContent(expected);
  });

  it("keeps a safe callbackUrl", () => {
    setQuery(api.registration.getMyRegistration, begun());
    renderAt(
      <RegisterIndex />,
      "/register",
      "/register?callbackUrl=%2Fauction%2Fabc"
    );
    expect(screen.getByTestId("loc")).toHaveTextContent(
      "/register/id?callbackUrl=%2Fauction%2Fabc"
    );
  });

  it("drops an unsafe callbackUrl", () => {
    setQuery(api.registration.getMyRegistration, begun());
    renderAt(
      <RegisterIndex />,
      "/register",
      "/register?callbackUrl=%2F%2Fevil.com"
    );
    expect(screen.getByTestId("loc")).toHaveTextContent(/^\/register\/id$/);
  });

  it("shows a loading state until the registration arrives", () => {
    renderAt(<RegisterIndex />, "/register", "/register");
    expect(
      screen.getByLabelText("Loading registration...")
    ).toBeInTheDocument();
  });

  it("keeps loading when the user has no profile yet", () => {
    setQuery(api.registration.getMyRegistration, null);
    renderAt(<RegisterIndex />, "/register", "/register");
    expect(
      screen.getByLabelText("Loading registration...")
    ).toBeInTheDocument();
  });

  describe("a buyer who has not started", () => {
    it("sees what they need, with the deposit, and one Start button", () => {
      setQuery(api.registration.getMyRegistration, makeRegistration());
      renderIndex("/register?callbackUrl=%2Fauction%2Fabc");

      expect(
        screen.getByRole("heading", { name: "Register to bid" })
      ).toBeInTheDocument();
      expect(
        screen.getAllByRole("listitem").map((item) => item.textContent)
      ).toEqual(
        [
          "Your ID or passport",
          "Proof of address, not older than 3 months",
          "R 5 000 deposit. It counts towards payment if you win, and can be refunded on request",
        ].map((text) => text.replace("R 5 000", "R\u00a05\u00a0000"))
      );
      expect(
        screen.getByText(
          "We check your documents within 2 business days. Your progress is saved after each step."
        )
      ).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Start" })).toHaveAttribute(
        "href",
        "/register/details?callbackUrl=%2Fauction%2Fabc"
      );
    });

    it("goes to the details step on Start", () => {
      setQuery(api.registration.getMyRegistration, makeRegistration());
      renderIndex();
      fireEvent.click(screen.getByRole("link", { name: "Start" }));
      expect(screen.getByTestId("loc")).toHaveTextContent("/register/details");
    });

    it("says nothing about a deposit when it is off", () => {
      setQuery(
        api.registration.getMyRegistration,
        makeRegistration({
          depositSettings: { enabled: false, amount: 5000, refundDays: 3 },
        })
      );
      renderIndex();
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
      expect(screen.queryByText(/deposit/i)).toBeNull();
    });

    it("keeps no outside return path on Start", () => {
      setQuery(api.registration.getMyRegistration, makeRegistration());
      renderIndex("/register?callbackUrl=https%3A%2F%2Fevil.com");
      expect(screen.getByRole("link", { name: "Start" })).toHaveAttribute(
        "href",
        "/register/details"
      );
      expect(remember()).not.toHaveBeenCalled();
    });
  });

  it.each(["%2Fsell", "%2Fsell%3Fedit%3Dl1"])(
    "asks a new seller to check their ID, with no deposit: %s",
    (callback) => {
      setQuery(api.registration.getMyRegistration, makeRegistration());
      renderIndex(`/register?callbackUrl=${callback}`);
      expect(
        screen.getByRole("heading", { name: "Check your ID" })
      ).toBeInTheDocument();
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
      expect(screen.queryByText(/deposit/i)).toBeNull();
    }
  );

  it.each(["%2Fregister", "%2Fregister%2Fstatus"])(
    "drops a return path that leads back into registration: %s",
    (callback) => {
      setQuery(api.registration.getMyRegistration, makeRegistration());
      renderIndex(`/register?callbackUrl=${callback}`);
      expect(screen.getByRole("link", { name: "Start" })).toHaveAttribute(
        "href",
        "/register/details"
      );
    }
  );

  it("remembers a lot nested inside a registration return path", () => {
    setQuery(api.registration.getMyRegistration, makeRegistration());
    renderIndex(
      "/register?callbackUrl=%2Fregister%3FcallbackUrl%3D%252Fauction%252Fabc"
    );
    expect(remember()).toHaveBeenCalledWith({ lotId: "abc" });
    expect(screen.getByRole("link", { name: "Start" })).toHaveAttribute(
      "href",
      "/register/details?callbackUrl=%2Fauction%2Fabc"
    );
  });

  it("does not show the start screen once a document is uploaded", () => {
    setQuery(
      api.registration.getMyRegistration,
      makeRegistration({ documents: [makeDoc("id_front", "rejected")] })
    );
    renderIndex();
    expect(screen.getByTestId("loc")).toHaveTextContent("/register/details");
  });

  describe("the lot they came from", () => {
    it.each([
      ["a new buyer", makeRegistration],
      ["a returning buyer", begun],
    ])("is remembered for %s", (_name, registration) => {
      setQuery(api.registration.getMyRegistration, registration());
      renderIndex("/register?callbackUrl=%2Fauction%2Fabc%3Fbid%3Dnext");
      expect(remember()).toHaveBeenCalledWith({ lotId: "abc" });
    });

    it.each([
      "/register",
      "/register?callbackUrl=%2Fauctions%2Fa1",
      "/register?callbackUrl=%2F%2Fevil.com%2Fauction%2Fabc",
    ])("is not stored for %s", (entry) => {
      setQuery(api.registration.getMyRegistration, makeRegistration());
      renderIndex(entry);
      expect(remember()).not.toHaveBeenCalled();
    });

    it("is not stored once the buyer may bid", () => {
      setQuery(
        api.registration.getMyRegistration,
        makeRegistration({ eligibility: { kind: "ok" } })
      );
      renderIndex("/register?callbackUrl=%2Fauction%2Fabc");
      expect(remember()).not.toHaveBeenCalled();
    });

    it("does not stop registration when it can't be saved", async () => {
      const warn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      remember().mockRejectedValue(new Error("offline"));
      setQuery(api.registration.getMyRegistration, makeRegistration());
      renderIndex("/register?callbackUrl=%2Fauction%2Fabc");
      await vi.waitFor(() => {
        expect(warn).toHaveBeenCalled();
      });
      expect(screen.getByRole("link", { name: "Start" })).toBeInTheDocument();
      warn.mockRestore();
    });
  });
});

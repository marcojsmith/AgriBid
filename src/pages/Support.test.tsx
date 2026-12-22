import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import { expectNoA11yViolations } from "@/test/axe";

import Support from "./Support";

const fixture = vi.hoisted(() => ({
  signedIn: true,
  loading: false,
  create: vi.fn(),
  token: vi.fn(),
}));

vi.mock("@/pages/help/HelpContact", () => ({ HelpContact: () => null }));
vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => ({ getToken: fixture.token }),
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isAuthenticated: fixture.signedIn,
    isLoading: fixture.loading,
  }),
  useQuery: () => [],
  useMutation: () => fixture.create,
}));

function show(path = "/support") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Support />
    </MemoryRouter>
  );
}

function fill() {
  fireEvent.change(screen.getByRole("combobox", { name: "Topic" }), {
    target: { value: "collection" },
  });
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "When can I collect?" },
  });
}

describe("Help contact", () => {
  beforeEach(() => {
    fixture.signedIn = true;
    fixture.loading = false;
    fixture.create.mockReset();
  });

  it("has no accessibility violations", async () => {
    show();
    await expectNoA11yViolations({ page: true });
  });

  it("shows the sign-in return path to a guest", () => {
    fixture.signedIn = false;
    show();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/login?${new URLSearchParams({ callbackUrl: "/support" })}`
    );
    expect(
      screen.queryByRole("link", { name: "My tickets" })
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();
  });

  it("keeps a follow-up in the guest callback", () => {
    fixture.signedIn = false;
    show("/support?from=old-ticket");
    const href = screen
      .getByRole("link", { name: "Sign in" })
      .getAttribute("href");
    expect(
      new URL(href ?? "", "https://example.test").searchParams.get(
        "callbackUrl"
      )
    ).toBe("/support?from=old-ticket");
  });

  it("waits for authentication", () => {
    fixture.loading = true;
    show();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("sends a topic and message, then shows the ticket reference and link", async () => {
    fixture.create.mockResolvedValue({
      ticketId: "ticket1",
      reference: "ABH-101",
    });
    show();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(fixture.create).toHaveBeenCalledWith({
      topic: "collection",
      message: "When can I collect?",
      lotId: undefined,
      previousTicketId: undefined,
    });
    expect(await screen.findByText("Ticket ABH-101")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "View my tickets" })
    ).toHaveAttribute("href", "/support/tickets/ticket1");
  });

  it("reports submission failures and keeps the message", async () => {
    fixture.create.mockRejectedValue(new Error("Please try again."));
    show();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Please try again."
    );
    expect(screen.getByLabelText("Message")).toHaveValue("When can I collect?");
  });

  it("refuses unsupported photos and lets the user remove a selected photo", () => {
    show();
    const input = screen.getByLabelText("Add photo");
    const unexpected = new File(["test"], "sample.svg", {
      type: "image/svg+xml",
    });
    fireEvent.change(input, { target: { files: { item: () => unexpected } } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose a JPG, PNG or WebP photo"
    );
    const photo = new File(["test"], "sample.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: { item: () => photo } } });
    expect(screen.getByText("sample.png")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    expect(screen.queryByText("sample.png")).not.toBeInTheDocument();
  });
});

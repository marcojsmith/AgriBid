import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";

import { SupportTab } from "./SupportTab";

const fixture = vi.hoisted(() => ({
  close: vi.fn().mockResolvedValue(null),
  reply: vi.fn().mockResolvedValue(null),
  earlier: vi.fn(),
}));
const ticket = {
  _id: "ticket",
  reference: "ABH-1",
  subject: "Collection",
  status: "open",
  message: "Original",
  customerName: "Thandi",
  userId: "customer",
  createdAt: 1,
  updatedAt: 3,
  queuedAt: 1,
  lot: { id: "lot", title: "Tractor" },
};
vi.mock("convex/react", () => ({
  useQuery: () => ticket,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "support:adminReply"
      ? fixture.reply
      : fixture.close,
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0]) => ({
    status: "CanLoadMore",
    loadMore: fixture.earlier,
    results:
      getFunctionName(ref) === "support:adminQueue"
        ? [ticket]
        : [
            {
              _id: "reply",
              authorRole: "customer",
              createdAt: 2,
              body: "Can my driver collect?",
            },
          ],
  }),
}));

it("opens a customer conversation and lets staff reply and close", async () => {
  render(
    <MemoryRouter>
      <SupportTab />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole("button", { name: /Collection/ }));
  expect(screen.getByText("Can my driver collect?")).toBeVisible();
  expect(screen.getByRole("link", { name: "Thandi" })).toHaveAttribute(
    "href",
    "/admin/users?userId=customer"
  );
  expect(screen.getByRole("link", { name: "Tractor" })).toHaveAttribute(
    "href",
    "/admin/lots?lotId=lot"
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Show earlier messages" })
  );
  expect(fixture.earlier).toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), {
    target: { value: "Yes, please call first." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
  await waitFor(() => {
    expect(fixture.reply).toHaveBeenCalledWith({
      ticketId: "ticket",
      body: "Yes, please call first.",
    });
  });
  fireEvent.click(screen.getByRole("button", { name: "Close ticket" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm close" }));
  await waitFor(() => {
    expect(fixture.close).toHaveBeenCalledWith({ ticketId: "ticket" });
  });
});

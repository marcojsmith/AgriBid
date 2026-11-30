import { fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";

import MyTickets from "./MyTickets";

const fixture = vi.hoisted(() => ({
  read: vi.fn().mockResolvedValue(null),
  loadMore: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useQuery: () => ({
    _id: "ticket",
    reference: "ABH-1",
    subject: "Collection",
    status: "open",
    message: "Original",
    createdAt: 1,
    newReply: true,
    lastStaffReply: {
      _id: "staff",
      authorRole: "admin",
      createdAt: 2,
      body: "Unread staff reply",
    },
  }),
  useMutation: () => fixture.read,
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0]) => ({
    results:
      getFunctionName(ref) === "support:getReplies"
        ? [
            {
              _id: "recent",
              authorRole: "customer",
              createdAt: 3,
              body: "Newest message",
            },
          ]
        : [],
    status: "CanLoadMore",
    loadMore: fixture.loadMore,
  }),
}));

it("shows the newest window and the unread staff reply before marking it read", () => {
  render(
    <MemoryRouter initialEntries={["/support/tickets/ticket"]}>
      <Routes>
        <Route path="/support/tickets/:ticketId" element={<MyTickets />} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByText("Newest message")).toBeVisible();
  expect(screen.getByText("Unread staff reply")).toBeVisible();
  expect(screen.queryByText("Original")).not.toBeInTheDocument();
  expect(fixture.read).toHaveBeenCalledWith({ ticketId: "ticket", replyAt: 2 });
  fireEvent.click(
    screen.getByRole("button", { name: "Show earlier messages" })
  );
  expect(fixture.loadMore).toHaveBeenCalled();
});

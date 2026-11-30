import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { HelpTopicList } from "./HelpTopicList";
import {
  NewReplyMarker,
  TicketMessage,
  TicketStatus,
} from "./TicketConversation";

it("links the topic shortcuts to their FAQ groups", () => {
  render(<HelpTopicList topics={[["buying", "Buying"]]} />);
  expect(screen.getByRole("navigation", { name: "FAQ topics" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Buying" })).toHaveAttribute(
    "href",
    "#topic-buying"
  );
});

it("shows a participant, body, and time for every thread entry", () => {
  render(
    <ol>
      <TicketMessage author="You" sentAt={0} body="Can I collect?" />
      <TicketMessage
        author="AgriBid"
        staff
        sentAt={1}
        body="Please call the seller."
      >
        <span>Photo</span>
      </TicketMessage>
    </ol>
  );
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByText("AgriBid")).toHaveClass("text-primary");
  expect(screen.getByText("Photo")).toBeVisible();
  expect(screen.getByText("Please call the seller.")).toBeVisible();
});

it("renders explicit state and unread labels", () => {
  render(
    <>
      <TicketStatus open />
      <TicketStatus open={false} />
      <NewReplyMarker />
    </>
  );
  expect(screen.getByText("Open")).toBeVisible();
  expect(screen.getByText("Closed")).toBeVisible();
  expect(screen.getByText("New reply")).toBeVisible();
});

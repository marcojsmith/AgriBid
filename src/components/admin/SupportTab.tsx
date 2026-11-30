import { useState, type SubmitEvent } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { Link } from "react-router-dom";
import { MessageCircle, UserRound } from "lucide-react";

import {
  TicketMessage,
  TicketStatus,
} from "@/components/ds/TicketConversation";
import { TicketPhoto } from "@/components/ds/TicketPhoto";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { formatSastDate } from "@/lib/dates";
import { cn, getErrorMessage } from "@/lib/utils";

import { ticketTopics } from "../../../convex/lib/helpTopics";
import { SUPPORT_TICKET_MAX_MESSAGE_LENGTH } from "../../../convex/constants";

function Thread({
  id,
  onClosed,
}: {
  id: Id<"supportTickets">;
  onClosed: () => void;
}) {
  const ticket = useQuery(api.support.adminGetTicket, { ticketId: id });
  const replies = usePaginatedQuery(
    api.support.adminGetReplies,
    { ticketId: id },
    { initialNumItems: 2 }
  );
  const reply = useMutation(api.support.adminReply);
  const close = useMutation(api.support.closeTicket);
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);

  async function act(closing: boolean) {
    setPending(true);
    setError("");
    setFeedback("");
    try {
      if (closing) {
        await close({ ticketId: id });
        setConfirmClose(false);
        setFeedback("Ticket closed.");
        onClosed();
      } else {
        await reply({ ticketId: id, body });
        setBody("");
        setFeedback("Reply sent.");
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending && body.trim()) void act(false);
  }

  if (ticket === undefined) return <LoadingIndicator />;
  if (ticket === null) return <p>Ticket not found.</p>;
  const { lot, customerName, userId } = ticket;
  const customer = customerName ?? "Customer";
  const open = ticket.status === "open";

  return (
    <section
      aria-label="Selected ticket"
      className="min-w-0 lg:border-l lg:border-border lg:pl-6"
    >
      <p className="num text-sm text-muted-foreground">{ticket.reference}</p>
      <div className="mt-1 flex items-baseline justify-between gap-3">
        <h2 className="wrap-anywhere font-sans text-lg font-semibold">
          {ticket.subject}
        </h2>
        <TicketStatus open={open} />
      </div>
      <Link
        className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary hover:underline"
        to={`/admin/users?${new URLSearchParams({ userId })}`}
      >
        <UserRound aria-hidden="true" className="size-4" />
        {customer}
      </Link>
      {lot && (
        <div className="flex items-center gap-3 border-y border-border py-2.5">
          {lot.image && (
            <img
              src={lot.image}
              alt=""
              className="aspect-4/3 w-16 rounded-lg object-cover"
            />
          )}
          <div>
            {lot.lotNumber !== undefined && (
              <p className="text-sm text-muted-foreground">
                Lot {lot.lotNumber}
              </p>
            )}
            <Link
              className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
              to={`/admin/lots?${new URLSearchParams({ lotId: lot.id })}`}
            >
              {lot.title}
            </Link>
          </div>
        </div>
      )}
      {ticket.previousReference && (
        <p className="py-2 text-sm text-muted-foreground">
          Follow-up to {ticket.previousReference}
        </p>
      )}
      {ticket.hasPhoto && (
        <div className="py-2">
          <TicketPhoto id={id} />
        </div>
      )}
      {replies.isLoading && <LoadingIndicator size="sm" />}
      {replies.status === "CanLoadMore" && (
        <Button
          variant="link"
          size="touch"
          className="px-0"
          onClick={() => {
            replies.loadMore(20);
          }}
        >
          Show earlier messages
        </Button>
      )}
      <ol aria-label="Conversation" className="border-t border-border">
        {replies.status === "Exhausted" && (
          <TicketMessage
            author={customer}
            sentAt={ticket.createdAt}
            body={ticket.message}
          />
        )}
        {[...replies.results].reverse().map((entry) => (
          <TicketMessage
            key={entry._id}
            author={entry.authorRole === "admin" ? "AgriBid" : customer}
            staff={entry.authorRole === "admin"}
            sentAt={entry.createdAt}
            body={entry.body}
          />
        ))}
      </ol>
      {open && (
        <form onSubmit={send} className="mt-4 space-y-3">
          <label className="grid gap-1.5 font-semibold">
            Reply
            <Textarea
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
              }}
              required
              maxLength={SUPPORT_TICKET_MAX_MESSAGE_LENGTH}
              className="min-h-16 resize-y bg-card"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="touch" disabled={pending}>
              Send reply
            </Button>
            <Button
              variant="outline"
              size="touch"
              disabled={pending}
              onClick={() => {
                setConfirmClose(true);
              }}
            >
              Close ticket
            </Button>
          </div>
        </form>
      )}
      {open && confirmClose && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span>Close this ticket?</span>
          <Button
            size="touch"
            disabled={pending}
            onClick={() => {
              void act(true);
            }}
          >
            Confirm close
          </Button>
          <Button
            size="touch"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setConfirmClose(false);
            }}
          >
            Cancel
          </Button>
        </div>
      )}
      {feedback && (
        <p role="status" className="mt-2 text-sm text-primary">
          {feedback}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Staff inbox with an indexed queue and a selected conversation.
 * @returns The open and closed ticket queues and thread controls.
 */
export function SupportTab() {
  const [status, setStatus] = useState<"open" | "closed">("open");
  const stats = useQuery(api.admin.getSupportStats);
  const [id, setId] = useState<Id<"supportTickets">>();
  const queue = usePaginatedQuery(
    api.support.adminQueue,
    { status },
    { initialNumItems: 20 }
  );
  const legacy = usePaginatedQuery(
    api.support.adminQueue,
    status === "closed" ? { status: "resolved" } : "skip",
    { initialNumItems: 20 }
  );
  const tickets =
    status === "closed"
      ? [...queue.results, ...legacy.results].sort(
          (a, b) => b.queuedAt - a.queuedAt
        )
      : queue.results;
  const selected = id ?? tickets.at(0)?._id;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(18rem,7fr)_minmax(0,12fr)]">
      <section aria-label="Ticket queue">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl
            ariaLabel="Ticket status"
            value={status}
            onChange={(value) => {
              setStatus(value);
              setId(undefined);
            }}
            options={[
              {
                value: "open",
                label:
                  stats?.open === undefined
                    ? "Open"
                    : `Open ${String(stats.open)}`,
              },
              {
                value: "closed",
                label:
                  stats?.resolved === undefined
                    ? "Closed"
                    : `Closed ${String(stats.resolved)}`,
              },
            ]}
          />
          <span className="text-sm text-muted-foreground">
            {status === "open" ? "Oldest first" : "Newest first"}
          </span>
        </div>
        {queue.isLoading && <LoadingIndicator />}
        {!queue.isLoading && tickets.length === 0 && (
          <p className="py-4 text-muted-foreground">No {status} tickets.</p>
        )}
        <ul className="border-t border-border">
          {tickets.map((ticket) => (
            <li key={ticket._id} className="border-b border-border">
              <button
                type="button"
                aria-pressed={selected === ticket._id}
                onClick={() => {
                  setId(ticket._id);
                }}
                className={cn(
                  "grid w-full grid-cols-[3.25rem_minmax(0,1fr)_auto] items-start gap-2 border-l-2 border-transparent p-2.5 text-left hover:bg-primary-soft",
                  selected === ticket._id && "border-primary bg-primary-soft"
                )}
              >
                {ticket.lot?.image ? (
                  <img
                    src={ticket.lot.image}
                    alt=""
                    className="aspect-4/3 w-full rounded-lg object-cover"
                  />
                ) : (
                  <span className="grid h-10 place-items-center rounded-md bg-muted">
                    <MessageCircle aria-hidden="true" className="size-5" />
                  </span>
                )}
                <span className="min-w-0">
                  <strong className="block wrap-anywhere">
                    {ticket.subject}
                  </strong>
                  <span className="block truncate text-sm text-muted-foreground">
                    {ticket.customerName
                      ? `${ticket.customerName} \u00b7 `
                      : ""}
                    {ticketTopics.find(([key]) => key === ticket.topic)?.[1] ??
                      "General"}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1 text-right">
                  <TicketStatus open={ticket.status === "open"} />
                  <time className="num text-xs text-muted-foreground">
                    {formatSastDate(ticket.queuedAt).slice(4)}
                  </time>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {(queue.status === "CanLoadMore" ||
          (status === "closed" && legacy.status === "CanLoadMore")) && (
          <Button
            size="touch"
            variant="outline"
            className="mt-2"
            onClick={() => {
              if (queue.status === "CanLoadMore") queue.loadMore(20);
              if (status === "closed" && legacy.status === "CanLoadMore")
                legacy.loadMore(20);
            }}
          >
            Show more tickets
          </Button>
        )}
      </section>
      {selected && (
        <Thread
          key={selected}
          id={selected}
          onClosed={() => {
            setStatus("closed");
            setId(selected);
          }}
        />
      )}
    </div>
  );
}

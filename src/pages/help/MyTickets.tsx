import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useAuth } from "@clerk/clerk-react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "convex/_generated/dataModel";
import { ChevronDown, ChevronLeft, MessageCircle } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";

import {
  NewReplyMarker,
  TicketMessage,
  TicketStatus,
} from "@/components/ds/TicketConversation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { formatSastDate } from "@/lib/dates";
import { getConvexSiteUrl } from "@/lib/documentRoutes";
import { cn, getErrorMessage } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/useMediaQuery";

import { SUPPORT_TICKET_MAX_MESSAGE_LENGTH } from "../../../convex/constants";
import { ticketTopics } from "../../../convex/lib/helpTopics";
import { HelpLayout } from "./HelpLayout";

type Ticket = FunctionReturnType<
  typeof api.support.getMyTickets
>["page"][number];
type ReadStatus = NonNullable<
  FunctionReturnType<typeof api.support.getMyTicket>
>["status"];
const titleStyle = "font-display text-xl font-semibold";
const pageSize = 20;

function useTickets(status: ReadStatus, show: boolean) {
  return usePaginatedQuery(
    api.support.getMyTickets,
    show ? { status } : "skip",
    { initialNumItems: pageSize }
  );
}

function TicketRow({
  ticket,
  selected,
}: {
  ticket: Ticket;
  selected: boolean;
}) {
  const { _id, lot, newReply, status, subject, topic, updatedAt } = ticket;
  return (
    <li className="border-b border-border">
      <Link
        to={`/support/tickets/${_id}`}
        aria-current={selected ? "page" : undefined}
        className={cn(
          "grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-start gap-2.5 py-3 hover:bg-primary-soft",
          selected && "bg-primary-soft lg:border-l-2 lg:border-primary lg:px-2"
        )}
      >
        {lot?.image ? (
          <img
            src={lot.image}
            alt=""
            loading="lazy"
            className="aspect-4/3 w-full rounded-lg object-cover"
          />
        ) : (
          <span className="grid h-10 place-items-center rounded-md bg-muted text-muted-foreground">
            <MessageCircle aria-hidden="true" className="size-5" />
          </span>
        )}
        <span className="grid min-w-0 gap-0.5">
          <strong className="wrap-anywhere leading-tight">{subject}</strong>
          <span className="truncate text-xs text-muted-foreground">
            {lot?.title ??
              ticketTopics.find(([key]) => key === topic)?.[1] ??
              "General"}
          </span>
          {newReply && <NewReplyMarker />}
        </span>
        <span className="flex flex-col items-end gap-0.5">
          <TicketStatus open={status === "open"} />
          <time
            className="num text-right text-xs text-muted-foreground"
            dateTime={new Date(updatedAt).toISOString()}
          >
            {formatSastDate(updatedAt)}
          </time>
        </span>
      </Link>
    </li>
  );
}

function TicketGroup({
  label,
  tickets,
  selected,
}: {
  label: string;
  tickets: ReturnType<typeof useTickets>[];
  selected?: string;
}) {
  const rows = tickets
    .flatMap(({ results }) => results)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <section aria-label={label}>
      {rows.length > 0 && (
        <ul className="border-t border-border">
          {rows.map((ticket) => (
            <TicketRow
              key={ticket._id}
              ticket={ticket}
              selected={ticket._id === selected}
            />
          ))}
        </ul>
      )}
      {tickets.some(({ status }) => status === "CanLoadMore") && (
        <Button
          variant="outline"
          size="touch"
          className="my-2"
          onClick={() => {
            for (const result of tickets) {
              if (result.status === "CanLoadMore") result.loadMore(pageSize);
            }
          }}
        >
          Show more {label.toLowerCase()}
        </Button>
      )}
      {tickets.some(({ status }) => status === "LoadingMore") && (
        <LoadingIndicator size="sm" />
      )}
    </section>
  );
}

function TicketPhoto({ id }: { id: Id<"supportTickets"> }) {
  const { getToken } = useAuth();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );

  async function view() {
    setBusy(true);
    try {
      const token = await getToken({ template: "convex" });
      if (!token) throw new Error("Sign in again to view the photo.");
      const response = await fetch(
        `${getConvexSiteUrl()}/tickets/photo?${new URLSearchParams({ id })}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!response.ok) throw new Error("Couldn't open the photo.");
      setUrl(URL.createObjectURL(await response.blob()));
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return url ? (
    <img
      src={url}
      alt="Photo attached to the ticket"
      className="mt-2 max-h-72 max-w-full rounded-lg object-contain"
    />
  ) : (
    <Button variant="outline" size="touch" onClick={view} disabled={busy}>
      {busy ? "Loading photo…" : "View photo"}
    </Button>
  );
}

function ReplyForm({
  ticketId,
  replyField,
}: {
  ticketId: Id<"supportTickets">;
  replyField: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const sendReply = useMutation(api.support.replyToTicket);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reply.trim()) return;
    setBusy(true);
    setError("");
    try {
      await sendReply({ ticketId, body: reply });
      setReply("");
      toast.success("Reply sent.");
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={send} className="my-4 space-y-3">
      <label className="grid gap-1.5 font-semibold">
        Reply
        <Textarea
          ref={replyField}
          value={reply}
          onChange={(event) => {
            setReply(event.target.value);
          }}
          required
          maxLength={SUPPORT_TICKET_MAX_MESSAGE_LENGTH}
          className="min-h-16 resize-y bg-card text-base font-normal"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {busy ? "Sending…" : "Send reply"}
      </Button>
    </form>
  );
}

function TicketThread({
  ticketId,
  markRead,
}: {
  ticketId: string;
  markRead: boolean;
}) {
  const ticket = useQuery(api.support.getMyTicket, { ticketId });
  const replies = usePaginatedQuery(
    api.support.getReplies,
    ticket ? { ticketId: ticket._id } : "skip",
    { initialNumItems: pageSize }
  );
  const read = useMutation(api.support.markTicketRead);
  const id = ticket?._id;
  const newestReply = replies.results.reduce<number | undefined>(
    (last, reply) => (reply.authorRole === "admin" ? reply.createdAt : last),
    undefined
  );
  const replyField = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (ticket?.newReply && id && newestReply !== undefined && markRead) {
      void read({ ticketId: id, replyAt: newestReply }).catch(
        (error: unknown) => {
          toast.error(getErrorMessage(error));
        }
      );
    }
  }, [id, markRead, newestReply, read, ticket?.newReply]);

  if (ticket === undefined) return <LoadingIndicator />;
  if (ticket === null) return <p role="status">Ticket not found.</p>;

  const {
    lot,
    reference,
    previousReference,
    subject,
    status,
    message,
    createdAt,
    hasPhoto,
  } = ticket;
  const open = status === "open";

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-2 lg:hidden">
        <Link
          to="/support/tickets"
          className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary"
        >
          <ChevronLeft aria-hidden="true" className="size-4" /> My tickets
        </Link>
        {open && (
          <Button
            variant="link"
            size="touch"
            className="px-0"
            onClick={() => {
              replyField.current?.focus();
            }}
          >
            Jump to reply <ChevronDown aria-hidden="true" />
          </Button>
        )}
      </div>
      <p className="num mb-1 text-sm text-muted-foreground">{reference}</p>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 className={titleStyle}>{subject}</h2>
        <TicketStatus open={open} />
      </div>
      {previousReference && (
        <p className="mb-2 text-sm text-muted-foreground">
          Follow-up to {previousReference}
        </p>
      )}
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
            {lot.lotNumber && (
              <p className="num text-sm text-muted-foreground">
                Lot {lot.lotNumber}
              </p>
            )}
            <Link
              className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline"
              to={`/auction/${lot.id}`}
            >
              {lot.title}
            </Link>
          </div>
        </div>
      )}
      <ol aria-label="Conversation">
        <TicketMessage author="You" sentAt={createdAt} body={message}>
          {hasPhoto && <TicketPhoto id={ticket._id} />}
        </TicketMessage>
        {replies.results.map((entry) => (
          <TicketMessage
            key={entry._id}
            author={entry.authorRole === "admin" ? "AgriBid" : "You"}
            staff={entry.authorRole === "admin"}
            sentAt={entry.createdAt}
            body={entry.body}
          />
        ))}
      </ol>
      {replies.isLoading && <LoadingIndicator size="sm" />}
      {replies.status === "CanLoadMore" && (
        <Button
          variant="outline"
          className="mt-3"
          onClick={() => {
            replies.loadMore(pageSize);
          }}
        >
          Show more replies
        </Button>
      )}
      {open &&
        (replies.status === "Exhausted" ||
          replies.status === "CanLoadMore") && (
          <ReplyForm
            key={ticket._id}
            ticketId={ticket._id}
            replyField={replyField}
          />
        )}
      {!open && (
        <Button variant="outline" asChild className="mt-4">
          <Link to={`/support?${new URLSearchParams({ from: ticket._id })}`}>
            Need more help?
          </Link>
        </Button>
      )}
    </>
  );
}

/**
 * Protected Help ticket list and conversation view.
 * @returns The customer ticket tab.
 */
export default function MyTickets() {
  const { ticketId } = useParams();
  const wide = useMediaQuery("(min-width: 64rem)");
  const showList = wide || ticketId === undefined;
  const open = useTickets("open", showList);
  const closed = useTickets("closed", showList);
  const legacy = useTickets("resolved", showList);
  const queues = [open, closed, legacy];
  const first = queues.flatMap(({ results }) => results).at(0);
  const selected = ticketId ?? (wide ? first?._id : undefined);

  return (
    <HelpLayout active="tickets" signedIn>
      <div
        className={cn(
          "grid gap-8",
          selected && "lg:grid-cols-[22.5rem_minmax(0,1fr)]"
        )}
      >
        {showList && (
          <div className={cn("min-w-0", selected === undefined && "max-w-150")}>
            {queues.some(({ status }) => status === "LoadingFirstPage") && (
              <LoadingIndicator />
            )}
            {first && (
              <>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className={titleStyle}>My tickets</h2>
                  <Button
                    asChild
                    variant="outline"
                    size="touch"
                    className="lg:hidden"
                  >
                    <Link to="/support">Contact us</Link>
                  </Button>
                </div>
                <TicketGroup
                  label="Open tickets"
                  tickets={[open]}
                  selected={selected}
                />
                <TicketGroup
                  label="Closed tickets"
                  tickets={[closed, legacy]}
                  selected={selected}
                />
              </>
            )}
            {!first && queues.every(({ status }) => status === "Exhausted") && (
              <section className="space-y-3 py-11">
                <MessageCircle
                  aria-hidden="true"
                  className="size-5 text-primary"
                />
                <h2 className={titleStyle}>No tickets yet</h2>
                <p className="text-muted-foreground">
                  Your messages to AgriBid and our replies will appear here.
                </p>
                <Button asChild>
                  <Link to="/support">Contact us</Link>
                </Button>
              </section>
            )}
          </div>
        )}
        {selected && (
          <section
            aria-label="Ticket thread"
            className="min-w-0 lg:border-l lg:border-border lg:pl-8"
          >
            <TicketThread
              key={selected}
              ticketId={selected}
              markRead={ticketId !== undefined}
            />
          </section>
        )}
      </div>
    </HelpLayout>
  );
}

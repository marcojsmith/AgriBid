import type { ReactNode } from "react";

import { formatSastDate } from "@/lib/dates";

/**
 * Compact Open / Closed label. Legacy resolved tickets are closed.
 * @param props - Component props.
 * @param props.open - Whether replies are still allowed.
 * @returns The status label.
 */
export function TicketStatus({ open }: { open: boolean }) {
  return open ? (
    <span className="rounded-sm bg-ok-soft px-2 py-0.5 text-sm font-semibold text-ok-fg">
      Open
    </span>
  ) : (
    <span className="rounded-sm border border-border px-2 text-sm text-muted-foreground">
      Closed
    </span>
  );
}

/**
 * Marks a ticket with an unread reply from AgriBid.
 * @returns The unread reply label.
 */
export function NewReplyMarker() {
  return <span className="text-sm font-semibold text-primary">New reply</span>;
}

/**
 * One dated, chronological message in a support conversation.
 * @param props - Component props.
 * @param props.author - Sender name as shown to the viewer.
 * @param props.staff - Whether the sender represents AgriBid.
 * @param props.sentAt - Send time in milliseconds.
 * @param props.body - Plain-text message.
 * @param props.children - Optional attachment affordance.
 * @returns One list item in the transcript.
 */
export function TicketMessage({
  author,
  staff = false,
  sentAt,
  body,
  children,
}: {
  author: string;
  staff?: boolean;
  sentAt: number;
  body: string;
  children?: ReactNode;
}) {
  return (
    <li className="space-y-1 border-b border-border py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <strong className={staff ? "text-primary" : undefined}>{author}</strong>
        <time
          dateTime={new Date(sentAt).toISOString()}
          className="num text-xs text-muted-foreground"
        >
          {formatSastDate(sentAt)}
        </time>
      </div>
      <p className="whitespace-pre-wrap wrap-anywhere">{body}</p>
      {children}
    </li>
  );
}

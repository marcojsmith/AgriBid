import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/useNow";
import { formatSastDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

import { NewWebhookDialog } from "./NewWebhookDialog";
import { RevokeDialog } from "./RevokeDialog";
import { RevokedRows, Section } from "./Section";
import { useSectionDialogs } from "./useSectionDialogs";
import {
  lastDeliveryLine,
  WEBHOOK_EVENTS,
  type LastDelivery,
} from "./webhookLabels";

type Endpoint = FunctionReturnType<
  typeof api.webhooks.listWebhookEndpoints
>[number];

const COLUMNS = "lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_9rem_5rem]";

/**
 * The line under a webhook saying how its latest delivery went.
 *
 * @param props - Component props
 * @param props.last - The newest delivery, or null
 * @param props.createdAt - When the endpoint was added
 * @returns The line
 */
function DeliveryLine({
  last,
  createdAt,
}: {
  last: LastDelivery;
  createdAt: number;
}) {
  const now = useNow(60_000);
  const { text, Icon, tone } = lastDeliveryLine(last, createdAt, now);
  return (
    <span
      className={cn(
        "col-start-1 mt-1 flex items-start gap-1.5 text-meta font-semibold lg:col-span-full",
        tone
      )}
    >
      {Icon ? (
        <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      ) : null}
      <span>{text}</span>
    </span>
  );
}

/**
 * Webhook endpoints: the active ones with their latest delivery, and the
 * revoked ones folded away. A signing secret is shown only once.
 *
 * @returns The section
 */
export function WebhooksSection() {
  const endpoints = useQuery(api.webhooks.listWebhookEndpoints);
  const deliveries = useQuery(api.webhooks.listLastDeliveries);
  const revokeEndpoint = useMutation(api.webhooks.revokeWebhookEndpoint);
  const dialogs = useSectionDialogs<Endpoint>();
  const { revoking } = dialogs;

  const active = endpoints?.filter((row) => row.revokedAt === null) ?? [];
  const revoked = endpoints?.filter((row) => row.revokedAt !== null) ?? [];

  return (
    <Section
      title="Webhooks"
      addLabel="Add webhook"
      addRef={dialogs.addRef}
      onAdd={dialogs.openAdd}
      loading={endpoints === undefined}
    >
      {active.length === 0 ? (
        <p className="border-b border-border py-5 text-muted-foreground">
          No webhooks.
        </p>
      ) : (
        <>
          <div
            aria-hidden="true"
            className={`hidden gap-x-4 border-b border-border py-2 text-meta font-semibold text-muted-foreground lg:grid ${COLUMNS}`}
          >
            <span>URL</span>
            <span>Events</span>
            <span>Added</span>
          </div>
          <ul>
            {active.map((row) => {
              const delivery = deliveries?.find(
                (entry) => entry.endpointId === row.endpointId
              );
              return (
                <li
                  key={row.endpointId}
                  className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border py-3 lg:py-2.5 ${COLUMNS}`}
                >
                  <span className="col-start-1 font-semibold break-all lg:col-start-auto">
                    {row.url}
                  </span>
                  <span className="col-start-1 my-1 flex flex-wrap gap-1 lg:col-start-auto lg:my-0">
                    {WEBHOOK_EVENTS.filter(([type]) =>
                      row.events.includes(type)
                    ).map(([type, label]) => (
                      <span
                        key={type}
                        className="rounded border border-border px-1.5 text-meta font-semibold whitespace-nowrap"
                      >
                        {label}
                      </span>
                    ))}
                  </span>
                  <span className="col-start-1 text-meta text-muted-foreground lg:col-start-auto">
                    <span className="lg:sr-only">Added </span>
                    {formatSastDate(row.createdAt)}
                  </span>
                  <Button
                    variant="ghost"
                    className="col-start-2 row-span-4 row-start-1 -mr-2 justify-self-end px-2 text-destructive hover:text-destructive lg:col-start-4 lg:row-span-1"
                    aria-label={`Revoke ${row.url}`}
                    onClick={(event) => {
                      dialogs.openRevoke(row, event.currentTarget);
                    }}
                  >
                    Revoke
                  </Button>
                  {delivery ? (
                    <DeliveryLine
                      last={delivery.last}
                      createdAt={row.createdAt}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <RevokedRows count={revoked.length}>
        {revoked.map((row) => (
          <li
            key={row.endpointId}
            className="border-b border-border py-2.5 text-meta text-muted-foreground"
          >
            <span className="block text-body font-semibold break-all">
              {row.url}
            </span>
            Revoked {formatSastDate(row.revokedAt ?? 0)}
          </li>
        ))}
      </RevokedRows>

      {dialogs.adding ? (
        <NewWebhookDialog
          returnFocusRef={dialogs.addRef}
          onClose={dialogs.closeAdd}
        />
      ) : null}
      {revoking ? (
        <RevokeDialog
          title="Revoke webhook?"
          confirmLabel="Revoke webhook"
          doneMessage="Webhook revoked"
          revoke={() => revokeEndpoint({ endpointId: revoking.endpointId })}
          returnFocusRef={dialogs.returnRef}
          onClose={dialogs.closeRevoke}
        >
          <b className="block">{revoking.url.replace(/^https:\/\//, "")}</b>
          Nothing more is sent to it, including retries. This can&apos;t be
          undone.
        </RevokeDialog>
      ) : null}
    </Section>
  );
}

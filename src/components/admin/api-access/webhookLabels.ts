import type { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import {
  Ban,
  CheckCircle2,
  Clock,
  RotateCw,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import { formatSastDate } from "@/lib/dates";

import {
  DELIVERY_RETENTION_MS,
  type WebhookEventType,
  type WebhookFailureReason,
} from "../../../../convex/lib/webhookValidators";

/** The newest delivery of an endpoint, as the server reports it. */
export type LastDelivery = FunctionReturnType<
  typeof api.webhooks.listLastDeliveries
>[number]["last"];

/** Every event, in the order shown. */
export const WEBHOOK_EVENTS: readonly (readonly [WebhookEventType, string])[] =
  [
    ["sale.published", "Sale published"],
    ["lot.sold", "Lot sold"],
    ["payment.confirmed", "Payment confirmed"],
  ];

const REASONS: Record<WebhookFailureReason, string> = {
  blocked_url: "URL not allowed",
  blocked_address: "Address not public",
  dns_failed: "Host not found",
  connection_failed: "Could not connect",
  timeout: "Timed out",
  redirect: "Redirected",
  http_status: "Error reply",
  send_failed: "Could not send",
};

const STATES: Record<
  NonNullable<LastDelivery>["state"],
  { text: string; Icon: LucideIcon; tone: string }
> = {
  sending: { text: "sending", Icon: Clock, tone: "text-muted-foreground" },
  retrying: { text: "failed, retrying", Icon: RotateCw, tone: "text-warn-fg" },
  delivered: { text: "delivered", Icon: CheckCircle2, tone: "text-ok-fg" },
  failed: { text: "failed", Icon: XCircle, tone: "text-destructive" },
  cancelled: { text: "cancelled", Icon: Ban, tone: "text-muted-foreground" },
};

/**
 * The words, icon and colour of an endpoint's last delivery line.
 *
 * @param last - The newest delivery, or null when there is no record of one
 * @param endpointCreatedAt - When the endpoint was added
 * @param now - The clock (ms)
 * @returns What to show
 */
export function lastDeliveryLine(
  last: LastDelivery,
  endpointCreatedAt: number,
  now: number
): { text: string; Icon: LucideIcon | null; tone: string } {
  if (!last) {
    // Records are pruned, so an older endpoint may have had some.
    const text =
      now - endpointCreatedAt > DELIVERY_RETENTION_MS
        ? "No deliveries in the last 30 days"
        : "No deliveries yet";
    return { text, Icon: null, tone: "text-muted-foreground" };
  }
  const { text, Icon, tone } = STATES[last.state];
  const detail =
    last.httpStatus !== null
      ? `HTTP ${String(last.httpStatus)}`
      : last.reason && REASONS[last.reason];
  const parts = [`Last delivery: ${text}`, formatSastDate(last.at), detail];
  return { text: parts.filter(Boolean).join(" · "), Icon, tone };
}

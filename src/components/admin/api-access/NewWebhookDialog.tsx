import { useState, type RefObject } from "react";
import { useAction } from "convex/react";
import { api } from "convex/_generated/api";

import { CheckRow } from "@/components/ds/CheckRow";
import { TextField } from "@/components/ds/TextField";

import {
  MAX_WEBHOOK_URL_LENGTH,
  webhookUrlProblem,
} from "../../../../convex/lib/webhookTarget";
import type { WebhookEventType } from "../../../../convex/lib/webhookValidators";
import { CreateSecretDialog } from "./CreateSecretDialog";
import { WEBHOOK_EVENTS } from "./webhookLabels";

/**
 * The form for a new endpoint; its signing secret is shown once. The URL is
 * checked with the server's own rule, which the server applies again.
 *
 * @param props - Component props
 * @param props.returnFocusRef - Focused on close
 * @param props.onClose - Called to close it
 * @returns The dialog
 */
export function NewWebhookDialog({
  returnFocusRef,
  onClose,
}: {
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const createEndpoint = useAction(api.webhooks.createWebhookEndpoint);
  const [url, setUrl] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<WebhookEventType>>(
    new Set()
  );
  const [errors, setErrors] = useState<{ url?: string; events?: string }>({});

  return (
    <CreateSecretDialog
      title="Add webhook"
      createdTitle="Signing secret"
      submitLabel="Add webhook"
      returnFocusRef={returnFocusRef}
      onClose={onClose}
      create={() => {
        const target = url.trim();
        const events = WEBHOOK_EVENTS.map(([type]) => type).filter((type) =>
          chosen.has(type)
        );
        const found = {
          url: webhookUrlProblem(target) ?? undefined,
          events:
            events.length === 0 ? "Choose at least one event." : undefined,
        };
        setErrors(found);
        if (found.url || found.events) return null;
        return createEndpoint({ url: target, events }).then(
          ({ secret }) => secret
        );
      }}
    >
      <TextField
        id="webhook-url"
        label="URL"
        hint="https, public address, port 443"
        value={url}
        onChange={setUrl}
        error={errors.url}
        inputMode="url"
        autoComplete="off"
        maxLength={MAX_WEBHOOK_URL_LENGTH}
      />
      <fieldset
        aria-describedby={errors.events ? "webhook-events-error" : undefined}
      >
        <legend className="text-sm font-semibold">Events</legend>
        {WEBHOOK_EVENTS.map(([type, label]) => (
          <CheckRow
            key={type}
            label={label}
            checked={chosen.has(type)}
            onChange={(checked) => {
              const next = new Set(chosen);
              if (checked) next.add(type);
              else next.delete(type);
              setChosen(next);
            }}
          />
        ))}
        {errors.events ? (
          <p
            id="webhook-events-error"
            role="alert"
            className="mt-1 text-sm font-semibold text-destructive"
          >
            {errors.events}
          </p>
        ) : null}
      </fieldset>
    </CreateSecretDialog>
  );
}

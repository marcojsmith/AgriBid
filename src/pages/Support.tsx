import { useRef, useState, type SubmitEvent } from "react";
import { useAuth } from "@clerk/clerk-react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Camera } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";

import { Banner } from "@/components/ds/Banner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { getConvexSiteUrl } from "@/lib/documentRoutes";
import { getErrorMessage } from "@/lib/utils";

import { SUPPORT_TICKET_MAX_MESSAGE_LENGTH } from "../../convex/constants";
import {
  MAX_TICKET_PHOTO_BYTES,
  ticketTopics,
} from "../../convex/lib/helpTopics";
import { HelpLayout } from "./help/HelpLayout";

const selectClass =
  "h-11 rounded-md border border-input bg-card px-3 text-base font-normal w-full";
const photoTypes = ["image/jpeg", "image/png", "image/webp"];
const sectionHeading = "font-display text-xl font-semibold";
interface TicketSent {
  ticketId: string;
  reference: string;
}

function isSent(value: unknown): value is TicketSent {
  return (
    typeof value === "object" &&
    value !== null &&
    "ticketId" in value &&
    typeof value.ticketId === "string" &&
    "reference" in value &&
    typeof value.reference === "string"
  );
}

async function submitPhoto(form: FormData, token: string) {
  const response = await fetch(`${getConvexSiteUrl()}/tickets/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data: unknown = await response.json();
  if (response.ok && isSent(data)) return data;
  const error =
    typeof data === "object" && data !== null && "error" in data
      ? data.error
      : null;
  throw new Error(
    typeof error === "string" ? error : "Couldn't send your message."
  );
}

/**
 * Signed-in Help form. The token callback also lets fixture renders stay offline.
 * @param props - Component props.
 * @param props.fetchToken - Retrieves the bearer token for an authenticated photo upload.
 * @returns The contact form or its confirmation.
 */
export function ContactForm({
  fetchToken,
}: {
  fetchToken: () => Promise<string | null>;
}) {
  const lots = useQuery(api.support.getTicketLots);
  const [params] = useSearchParams();
  const previousTicketId = params.get("from");
  const previous = useQuery(
    api.support.getMyTicket,
    previousTicketId ? { ticketId: previousTicketId } : "skip"
  );
  const createTicket = useMutation(api.support.createTicket);
  const fileInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [sent, setSent] = useState<TicketSent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const followUp = previous?.status !== "open" ? previous : null;

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const topic = ticketTopics.find(
      ([value]) => value === form.get("topic")
    )?.[0];
    const message = form.get("message");
    const selected = lots?.find((lot) => lot.id === form.get("lotId"));
    if (!topic || typeof message !== "string" || !message.trim()) {
      setError("Choose a topic and enter a message.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (photo) {
        const token = await fetchToken();
        if (!token) throw new Error("Sign in again to send your message.");
        form.set("photo", photo);
        if (followUp) form.set("previousTicketId", followUp._id);
        setSent(await submitPhoto(form, token));
      } else {
        setSent(
          await createTicket({
            topic,
            message,
            lotId: selected?.id,
            previousTicketId: followUp?._id,
          })
        );
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <section className="max-w-150">
        <Banner kind="ok" className="mb-3">
          Sent to AgriBid
        </Banner>
        <h2 className={sectionHeading}>We’ll reply in My tickets.</h2>
        <p className="num mt-1 mb-4 text-muted-foreground">
          Ticket {sent.reference}
        </p>
        <Button asChild>
          <Link to={`/support/tickets/${sent.ticketId}`}>View my tickets</Link>
        </Button>
      </section>
    );
  }

  if (previousTicketId && (previous === undefined || lots === undefined))
    return <LoadingIndicator />;

  return (
    <form
      onSubmit={send}
      aria-label="Contact us"
      className="grid max-w-138 gap-4"
    >
      {followUp && (
        <p className="text-sm text-muted-foreground">
          Following up on {followUp.reference}
        </p>
      )}
      <label className="grid gap-1.5 font-semibold">
        Topic
        <select
          name="topic"
          required
          defaultValue={followUp?.topic ?? ""}
          className={selectClass}
        >
          <option value="">Choose a topic</option>
          {ticketTopics.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1.5 font-semibold">
        <span>
          Lot{" "}
          <span className="text-sm font-normal text-muted-foreground">
            optional
          </span>
        </span>
        <select
          name="lotId"
          defaultValue={followUp?.lot?.id ?? ""}
          className={selectClass}
        >
          <option value="">
            {lots === undefined ? "Loading lots…" : "No lot selected"}
          </option>
          {lots?.map((lot) => (
            <option key={lot.id} value={lot.id}>
              {lot.lotNumber ? `Lot ${String(lot.lotNumber)} · ` : ""}
              {lot.title}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1.5 font-semibold">
        Message
        <Textarea
          name="message"
          required
          maxLength={SUPPORT_TICKET_MAX_MESSAGE_LENGTH}
          className="h-28 resize-y bg-card text-base font-normal"
        />
      </label>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <label
          className={buttonVariants({
            variant: "outline",
            size: "touch",
            className:
              "relative cursor-pointer focus-within:ring-2 focus-within:ring-ring",
          })}
        >
          <Camera aria-hidden="true" /> Add photo
          <input
            ref={fileInput}
            type="file"
            name="photo"
            accept={photoTypes.join(",")}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            onChange={(event) => {
              const file = event.currentTarget.files?.item(0);
              if (!file) return;
              if (
                !photoTypes.includes(file.type) ||
                file.size > MAX_TICKET_PHOTO_BYTES
              ) {
                event.currentTarget.value = "";
                setPhoto(null);
                setError("Choose a JPG, PNG or WebP photo up to 10 MB.");
              } else {
                setError("");
                setPhoto(file);
              }
            }}
          />
        </label>
        <span className="wrap-anywhere text-sm text-muted-foreground">
          {photo?.name ?? "Optional"}
        </span>
        {photo && (
          <Button
            variant="ghost"
            size="touch"
            onClick={() => {
              if (fileInput.current) fileInput.current.value = "";
              setPhoto(null);
            }}
          >
            Remove photo
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy} className="justify-self-start">
        {busy ? "Sending…" : "Send message"}
      </Button>
    </form>
  );
}

/**
 * Public Contact us tab with a sign-in prompt for guests.
 * @returns The contact tab.
 */
export default function Support() {
  const { pathname, search } = useLocation();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { getToken } = useAuth();

  return (
    <HelpLayout active="contact" signedIn={isAuthenticated}>
      {isLoading ? (
        <LoadingIndicator />
      ) : isAuthenticated ? (
        <ContactForm fetchToken={() => getToken({ template: "convex" })} />
      ) : (
        <section className="space-y-3">
          <h2 className={sectionHeading}>Contact us</h2>
          <p className="text-muted-foreground">
            Sign in to send a message and see our reply.
          </p>
          <Button asChild>
            <Link
              to={`/login?${new URLSearchParams({ callbackUrl: pathname + search })}`}
            >
              Sign in
            </Link>
          </Button>
        </section>
      )}
    </HelpLayout>
  );
}

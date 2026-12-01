import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { AlertTriangle, Check, ChevronLeft, Loader2 } from "lucide-react";

import { Banner } from "@/components/ds/Banner";
import { RegProgress } from "@/components/ds/RegProgress";
import { showToast } from "@/components/ds/showToast";
import { Button } from "@/components/ui/button";
import {
  usePhotoUploads,
  type UploadSlot,
} from "@/hooks/listing-wizard/usePhotoUploads";
import {
  useSellDraft,
  type SellDraftState,
} from "@/hooks/listing-wizard/useSellDraft";
import { formatSastDate } from "@/lib/dates";
import {
  SELL_STEPS,
  firstOpenStep,
  machineErrors,
  photoProgress,
  priceErrors,
  type SellDraft,
  type SellSettings,
  type SellStep,
} from "@/lib/sellForm";
import { getErrorMessage } from "@/lib/utils";

import { SellSideCard } from "./SellSideCard";
import { explainSubmitError } from "./submitErrors";
import { MachineStep } from "./steps/MachineStep";
import { PhotosStep } from "./steps/PhotosStep";
import { PriceStep } from "./steps/PriceStep";
import { ReviewStep } from "./steps/ReviewStep";

/** Page title per step. */
const HEADINGS: Record<SellStep, string> = {
  1: "Photos",
  2: "The machine",
  3: "Condition and price",
  4: "Check and send",
};

/** Underlined text link style of "Back · Save and exit". */
const TEXT_LINK =
  "inline-flex min-h-11 items-center text-body font-semibold text-primary underline underline-offset-2";

/**
 * Reads the `step` search parameter.
 *
 * @param raw - The parameter
 * @returns The step, or null when missing or invalid
 */
function parseStep(raw: string | null): SellStep | null {
  const n = Number(raw);
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : null;
}

/**
 * "Draft saved Tue 24 Nov, 16:20", "Saving…", "Uploading 2 photos…" or the
 * save error. Never says "saved" while a photo is still uploading.
 *
 * @param props - Component props
 * @param props.draft - The draft state
 * @param props.uploading - Uploads still running
 * @returns The line, or null before the first save
 */
function SaveLine({
  draft,
  uploading,
}: {
  draft: SellDraftState;
  uploading: number;
}) {
  if (draft.saveState === "error") {
    return (
      <p
        role="alert"
        className="mt-0 mb-1 flex items-center gap-1.5 text-meta font-semibold text-destructive"
      >
        <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
        {draft.saveError}
      </p>
    );
  }
  if (uploading > 0) {
    return (
      <p
        className="mt-0 mb-1 flex items-center gap-1.5 text-meta text-muted-foreground"
        aria-live="polite"
      >
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
        {uploading === 1
          ? "Uploading 1 photo…"
          : `Uploading ${String(uploading)} photos…`}
      </p>
    );
  }
  if (draft.saveState === "saving") {
    return (
      <p
        className="mt-0 mb-1 text-meta text-muted-foreground"
        aria-live="polite"
      >
        Saving…
      </p>
    );
  }
  if (draft.savedAt === null) return null;
  return (
    <p
      className="mt-0 mb-1 flex items-center gap-1.5 text-meta text-muted-foreground"
      aria-live="polite"
    >
      <Check aria-hidden="true" className="size-3.5 text-primary" />
      {`Draft saved ${formatSastDate(draft.savedAt)}`}
    </p>
  );
}

interface SellWizardProps {
  /** The draft to resume, or null for a new listing. */
  initial: SellDraft | null;
  settings: SellSettings;
  /** Called when the first save creates the lot. */
  onCreated: (lotId: string) => void;
}

/**
 * The Sell wizard (sell-r1): Photos, The machine, Condition and price, then
 * Check and send. Saves as you go (there is no Save button, only "Save and
 * exit"), keeps the step in the URL, shows each step's errors when the
 * seller tries to go on, and opens the step that fixes a refusal from the
 * server. A desktop side card lists the steps and who is selling.
 *
 * Uploads live here, not in a step, so they carry on across steps. "Save and
 * exit" waits for them before it saves and says "saved"; Send waits too.
 * If the wizard closes mid-upload, the photo is still saved once it is in.
 * Focus moves to the step heading on every step change, or to the first
 * invalid field when a step can't go on.
 *
 * @param props - Component props
 * @param props.initial - The draft to resume
 * @param props.settings - Commission, VAT, approval time and the shot list
 * @param props.onCreated - Called with the new lot id
 * @returns The wizard
 */
export function SellWizard({ initial, settings, onCreated }: SellWizardProps) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const draft = useSellDraft({ initial, onCreated });
  const { form, update, lotId, flush } = draft;
  const readiness = useQuery(api.sell.getMySellerReadiness);
  const addresses = useQuery(api.sell.getMyCollectionAddresses);
  const categories = useQuery(api.auctions.getCategories);
  const submit = useMutation(api.lots.mutations.lifecycle.submitLotForReview);

  const [now] = useState(() => Date.now());
  const [step, setStepState] = useState<SellStep>(
    () =>
      parseStep(params.get("step")) ??
      (initial ? firstOpenStep(form, settings, now) : 1)
  );
  const [checked, setChecked] = useState<Partial<Record<SellStep, boolean>>>(
    {}
  );
  const [serverError, setServerError] = useState<{
    step: SellStep;
    message: string;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Where focus goes after the next render (a new object each request).
  const [focusTo, setFocusTo] = useState<{
    target: "heading" | "invalid";
  } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const onUploaded = useCallback(
    (slot: UploadSlot, storageId: string) => {
      update((f) =>
        slot === "video"
          ? { ...f, coldStartVideo: storageId }
          : { ...f, photos: { ...f.photos, [slot]: storageId } }
      );
    },
    [update]
  );
  const savedPreviews = useMemo(() => {
    const urls: Record<string, string> = {};
    for (const photo of initial?.photos ?? []) {
      if (photo.url) urls[photo.ref] = photo.url;
    }
    return urls;
  }, [initial]);
  const uploads = usePhotoUploads({ savedPreviews, onUploaded });
  const { settle } = uploads;

  // Closing mid-upload: save the photo once it is in (the draft hook already
  // saves other changes on close). Runs on unmount only, with the latest
  // callbacks.
  const onClose = useRef({ settle, flush });
  useEffect(() => {
    onClose.current = { settle, flush };
  });
  useEffect(() => {
    const latest = onClose;
    return () => {
      const { settle: settleAll, flush: save } = latest.current;
      void settleAll()
        .then(() => save())
        .catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (focusTo === null) return;
    if (focusTo.target === "invalid") {
      const invalid = top.current?.querySelector<HTMLElement>(
        '[aria-invalid="true"], [data-invalid="true"]'
      );
      const field = invalid?.matches("input, select, textarea")
        ? invalid
        : invalid?.querySelector<HTMLElement>("input, select, textarea");
      if (field) {
        field.focus();
        return;
      }
    }
    heading.current?.focus();
  }, [focusTo]);

  const progress = photoProgress(form, settings);
  const machine = machineErrors(form, now);
  const price = priceErrors(form);
  const complete: Record<SellStep, boolean> = {
    1: progress.remaining === 0,
    2: Object.keys(machine).length === 0,
    3: Object.keys(price).length === 0,
    4: false,
  };

  // Keep the step in the URL (replace), so a reload opens the same step.
  useEffect(() => {
    if (params.get("step") === String(step)) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("step", String(step));
        return next;
      },
      { replace: true }
    );
  }, [step, params, setParams]);

  const goTo = (next: SellStep) => {
    setStepState(next);
    top.current?.scrollIntoView({ block: "start" });
    setFocusTo({ target: "heading" });
  };

  const next = () => {
    if (!complete[step]) {
      setChecked((c) => ({ ...c, [step]: true }));
      top.current?.scrollIntoView({ block: "start" });
      setFocusTo({ target: "invalid" });
      return;
    }
    flush().catch(() => undefined);
    goTo((step + 1) as SellStep);
  };

  const saveAndExit = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      // Never say "saved" while a photo is still on its way.
      await settle();
      const id = await flush();
      if (id) showToast("Draft saved. Find it in My listings.");
      void navigate("/dashboard/listings");
    } catch (error) {
      setLeaving(false);
      showToast(getErrorMessage(error, "Couldn't save your draft."), "error");
    }
  };

  const send = async () => {
    if (uploads.pendingCount > 0) return;
    const open = ([1, 2, 3] as const).find((n) => !complete[n]);
    if (open) {
      setChecked((c) => ({ ...c, [open]: true }));
      setStepState(open);
      top.current?.scrollIntoView({ block: "start" });
      setFocusTo({ target: "invalid" });
      return;
    }
    setSending(true);
    setServerError(null);
    try {
      await settle();
      const id = await flush();
      if (id === null) throw new Error("The draft wasn't saved.");
      await submit({ lotId: id as Id<"lots"> });
      void navigate("/dashboard/listings", {
        state: { sentForApproval: true, lotId: id },
      });
    } catch (error) {
      const help = explainSubmitError(error);
      if (help) {
        setServerError(help);
        goTo(help.step);
      } else {
        showToast(
          getErrorMessage(error, "Couldn't send it. Try again."),
          "error"
        );
      }
    } finally {
      setSending(false);
    }
  };

  const callbackUrl = lotId ? `/sell?edit=${lotId}&step=4` : "/sell";
  const shownErrors = (s: SellStep) => checked[s] === true;
  const errorCount =
    step === 2
      ? Object.keys(machine).length
      : step === 3
        ? Object.keys(price).length
        : 0;
  const isResend = initial?.status === "rejected";

  return (
    <div className="mx-auto max-w-page pb-10 lg:grid lg:grid-cols-[minmax(0,760px)_1fr] lg:items-start lg:gap-[72px]">
      <div ref={top} className="min-w-0 scroll-mt-20">
        <Link
          to="/dashboard/listings"
          className="inline-flex min-h-11 items-center gap-1 text-body font-semibold lg:min-h-12"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          My listings
        </Link>
        <RegProgress
          step={step}
          total={4}
          label={SELL_STEPS[step - 1]}
          className="mt-1 mb-2"
        />
        <SaveLine draft={draft} uploading={uploads.pendingCount} />
        <h1
          ref={heading}
          tabIndex={-1}
          className="mt-1.5 mb-1.5 font-display text-title leading-tight font-semibold outline-none lg:text-title-xl"
        >
          {HEADINGS[step]}
        </h1>
        {isResend && initial.rejectionReason ? (
          <Banner kind="warn" className="mb-3 whitespace-pre-wrap">
            {`Not approved: ${initial.rejectionReason}`}
          </Banner>
        ) : null}
        {serverError?.step === step ? (
          <Banner kind="warn" className="mb-3">
            {serverError.message}
          </Banner>
        ) : null}
        {shownErrors(step) && errorCount > 0 ? (
          <Banner kind="warn" className="mb-3">
            {errorCount === 1
              ? "1 thing to fix before you continue."
              : `${String(errorCount)} things to fix before you continue.`}
          </Banner>
        ) : null}

        {step === 1 ? (
          <PhotosStep
            form={form}
            update={update}
            settings={settings}
            progress={progress}
            uploads={uploads}
          />
        ) : null}
        {step === 2 ? (
          <MachineStep
            form={form}
            update={update}
            errors={shownErrors(2) ? machine : {}}
            categories={categories ?? []}
            addresses={addresses}
          />
        ) : null}
        {step === 3 ? (
          <PriceStep
            form={form}
            update={update}
            errors={shownErrors(3) ? price : {}}
            settings={settings}
          />
        ) : null}
        {step === 4 ? (
          <ReviewStep
            form={form}
            settings={settings}
            readiness={readiness ?? undefined}
            previews={uploads.previews}
            goTo={goTo}
            callbackUrl={callbackUrl}
            onSend={() => {
              void send();
            }}
            sending={sending}
            sendLabel={isResend ? "Send again" : "Send for approval"}
            uploading={uploads.pendingCount > 0}
          />
        ) : (
          <Button
            type="button"
            className="mt-3.5 w-full text-body font-semibold"
            onClick={next}
            disabled={step === 1 && !complete[1]}
            aria-describedby={step === 1 ? "photo-count" : undefined}
          >
            {`Next: ${SELL_STEPS[step]}`}
          </Button>
        )}

        <p className="mt-3.5 mb-0 text-center text-body">
          {step > 1 ? (
            <>
              <button
                type="button"
                className={TEXT_LINK}
                onClick={() => {
                  goTo((step - 1) as SellStep);
                }}
              >
                Back
              </button>
              <span aria-hidden="true"> · </span>
            </>
          ) : null}
          <button
            type="button"
            className={TEXT_LINK}
            disabled={leaving}
            onClick={() => {
              void saveAndExit();
            }}
          >
            {draft.saveState === "saving" || leaving ? (
              <Loader2
                aria-hidden="true"
                className="mr-1 size-4 animate-spin"
              />
            ) : null}
            {leaving && uploads.pendingCount > 0
              ? "Finishing uploads…"
              : "Save and exit"}
          </button>
        </p>
      </div>
      <aside aria-label="Your listing" className="hidden pt-11 lg:block">
        <SellSideCard
          step={step}
          complete={complete}
          photoLine={`${String(progress.have)} of ${String(progress.total)} photos`}
          readiness={readiness ?? undefined}
          address={form.address}
        />
      </aside>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";

import {
  EMPTY_SELL_FORM,
  formFromDraft,
  toSaveDraftArgs,
  type SellDraft,
  type SellForm,
} from "@/lib/sellForm";
import { getRateLimit } from "@/lib/rateLimitError";
import { getErrorMessage } from "@/lib/utils";

/** How long after the last change a draft is saved. */
export const AUTOSAVE_DELAY_MS = 800;

/**
 * Pending retry per lot. A newer save of the lot, from this wizard or a
 * reopened one, drops it, so old values are never written over new ones.
 */
const pendingRetries = new Map<string, ReturnType<typeof setTimeout>>();

/** Where the latest save stands. */
export type SaveState = "idle" | "saving" | "saved" | "error";

/** What {@link useSellDraft} returns. */
export interface SellDraftState {
  form: SellForm;
  /** Changes the form; the draft saves itself shortly after. */
  update: (change: Partial<SellForm> | ((form: SellForm) => SellForm)) => void;
  /** The lot, once the first save created it. */
  lotId: string | null;
  /** When the draft was last saved. */
  savedAt: number | null;
  saveState: SaveState;
  /** The last save's error, shown to the seller. */
  saveError: string | null;
  /**
   * Saves any unsaved change now (waiting for a save already running).
   * Resolves with the lot id; rejects when the save fails.
   */
  flush: () => Promise<string | null>;
}

interface Options {
  /** The draft being resumed, or null for a new listing. */
  initial: SellDraft | null;
  /** Called once when the first save creates the lot. */
  onCreated?: (lotId: string) => void;
  /** Autosave delay (ms). */
  delayMs?: number;
}

/**
 * The Sell wizard's form, saved as you go with `saveDraft` (drafts need no ID
 * check). Saves run one at a time: a change made while a save runs is saved
 * right after it, so a new listing is only ever created once. Unsaved
 * changes are saved when the wizard closes. A save refused for coming too
 * often is sent again by itself once the server allows it.
 *
 * @param options - Hook options
 * @param options.initial - The draft to resume, or null
 * @param options.onCreated - Called with the new lot id after the first save
 *   (only while the wizard is open)
 * @param options.delayMs - Autosave delay
 * @returns The form, its save state and `flush`
 */
export function useSellDraft({
  initial,
  onCreated,
  delayMs = AUTOSAVE_DELAY_MS,
}: Options): SellDraftState {
  const saveDraft = useMutation(api.auctions.mutations.create.saveDraft);
  const [form, setForm] = useState<SellForm>(() =>
    initial ? formFromDraft(initial) : EMPTY_SELL_FORM
  );
  const [lotId, setLotId] = useState<string | null>(initial?.lotId ?? null);
  const [savedAt, setSavedAt] = useState<number | null>(
    initial?.updatedAt ?? null
  );
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const formRef = useRef(form);
  // The form and angle map as the server last had them, to send only what
  // changed since. The stored angles can lack shots the form shows.
  const savedRef = useRef(form);
  const savedAnglesRef = useRef<Readonly<Record<string, string>>>(
    initial?.imageAngles ?? {}
  );
  const lotIdRef = useRef(lotId);
  const dirtyRef = useRef(false);
  const runningRef = useRef<Promise<string | null> | null>(null);
  const againRef = useRef(false);
  // Pending retry of a save the server refused for coming too often. It is
  // left running when the wizard closes, so the change still gets saved.
  const retryRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onCreatedRef = useRef(onCreated);
  // A first save can finish after the wizard closed (the seller left): its
  // `onCreated` would then steer a page that is no longer the Sell page.
  const mountedRef = useRef(true);
  useEffect(() => {
    onCreatedRef.current = onCreated;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const update = useCallback<SellDraftState["update"]>((change) => {
    const next =
      typeof change === "function"
        ? change(formRef.current)
        : { ...formRef.current, ...change };
    formRef.current = next;
    dirtyRef.current = true;
    setForm(next);
    setVersion((v) => v + 1);
  }, []);

  const run = useCallback(async (): Promise<string | null> => {
    // A change made while a save runs sets `againRef`; save once more then.
    const again = (): boolean => againRef.current;
    do {
      againRef.current = false;
      dirtyRef.current = false;
      const sent = formRef.current;
      const args = toSaveDraftArgs(
        sent,
        lotIdRef.current,
        savedRef.current,
        savedAnglesRef.current
      );
      const id = await saveDraft(args);
      clearTimeout(pendingRetries.get(id));
      pendingRetries.delete(id);
      savedRef.current = sent;
      savedAnglesRef.current = args.imageAngles ?? savedAnglesRef.current;
      if (lotIdRef.current === null) {
        lotIdRef.current = id;
        setLotId(id);
        if (mountedRef.current) onCreatedRef.current?.(id);
      }
      setSavedAt(Date.now());
    } while (again());
    return lotIdRef.current;
  }, [saveDraft]);

  const flush = useCallback(
    function flushDraft(): Promise<string | null> {
      if (runningRef.current) {
        againRef.current = true;
        return runningRef.current;
      }
      if (!dirtyRef.current) return Promise.resolve(lotIdRef.current);
      setSaveState("saving");
      const running = run()
        .then(
          (id) => {
            setSaveState("saved");
            setSaveError(null);
            return id;
          },
          (error: unknown) => {
            // Keep the change so the next edit (or Next) tries again.
            dirtyRef.current = true;
            setSaveState("error");
            const limit = getRateLimit(error);
            clearTimeout(retryRef.current);
            if (limit) {
              retryRef.current = setTimeout(() => {
                flushDraft().catch(() => undefined);
              }, limit.retryAfterMs);
              if (lotIdRef.current !== null) {
                pendingRetries.set(lotIdRef.current, retryRef.current);
              }
            }
            setSaveError(
              limit
                ? `${limit.message} Your changes are kept and will save automatically.`
                : getErrorMessage(
                    error,
                    "Couldn't save your draft. Check your signal."
                  )
            );
            throw error;
          }
        )
        .finally(() => {
          runningRef.current = null;
        });
      runningRef.current = running;
      return running;
    },
    [run]
  );

  useEffect(() => {
    if (version === 0) return;
    const timer = setTimeout(() => {
      flush().catch(() => undefined);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [version, delayMs, flush]);

  // Save what is left when the wizard closes.
  useEffect(
    () => () => {
      if (dirtyRef.current) flush().catch(() => undefined);
    },
    [flush]
  );

  return { form, update, lotId, savedAt, saveState, saveError, flush };
}

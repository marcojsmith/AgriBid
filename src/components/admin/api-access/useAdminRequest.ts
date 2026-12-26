import { useRef, useState } from "react";
import { ConvexError } from "convex/values";

import { getErrorMessage } from "@/lib/utils";

/** Shown for anything the server did not word for the admin. */
const UNKNOWN_FAILURE =
  "Something went wrong. Check the list before trying again.";

/**
 * One request at a time, with its error as text. Nothing is logged: a reply
 * can hold a shown-once secret.
 *
 * @returns `busy`, `error` and `run`, which calls `done` on success only
 */
export function useAdminRequest() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State lags a render behind a fast double submit; the ref does not.
  const inFlight = useRef(false);

  const run = async <T>(
    request: () => Promise<T>,
    done: (result: T) => void
  ) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      done(await request());
    } catch (err) {
      setError(
        err instanceof ConvexError ? getErrorMessage(err) : UNKNOWN_FAILURE
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return { busy, error, run };
}

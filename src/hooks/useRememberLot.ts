import { useEffect } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";

import { lotIdOf } from "@/hooks/useCallbackLot";
import type { Registration } from "@/lib/registrationCopy";

/**
 * When a buyer who cannot bid yet arrives with a lot page as the return path,
 * asks the server to remember that lot so approval can lead back to it.
 *
 * @param callbackUrl - The safe return path, or null
 * @param registration - The buyer's registration, once loaded
 */
export function useRememberLot(
  callbackUrl: string | null,
  registration: Registration | null | undefined
): void {
  const rememberLot = useMutation(api.registration.rememberMyRegistrationLot);
  const lotId = callbackUrl ? lotIdOf(callbackUrl) : null;
  const registering =
    registration != null && registration.eligibility.kind !== "ok";

  useEffect(() => {
    if (!lotId || !registering) return;
    // Only a convenience: registration carries on if it can't be saved.
    rememberLot({ lotId }).catch((err: unknown) => {
      console.warn("Couldn't remember the lot:", err);
    });
  }, [lotId, registering, rememberLot]);
}

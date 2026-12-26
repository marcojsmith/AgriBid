import { createContext, useContext } from "react";

/** Clerk identity used to bind watch subscriptions to the signed-in account. */
export const WatchIdentity = createContext<string | undefined>(undefined);

/** @returns The current watch identity, if resolved */
export function useWatchIdentity() {
  return useContext(WatchIdentity);
}

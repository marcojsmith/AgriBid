import type { ReactNode } from "react";

import { useSession } from "@/lib/auth-client";

import { WatchIdentity } from "./watchIdentityContext";

/**
 * Supplies the Clerk identity to watch subscriptions.
 *
 * @param props - Provider props
 * @param props.children - Descendants that can display watch state
 * @returns The identity provider
 */
export function WatchIdentityProvider({ children }: { children: ReactNode }) {
  const { data } = useSession();
  return <WatchIdentity value={data?.user.id}>{children}</WatchIdentity>;
}

/**
 * Supplies a deterministic identity to isolated design fixtures.
 *
 * @param props - Provider props
 * @param props.children - Fixture content
 * @returns The fixture provider
 */
export function FixtureWatchIdentity({ children }: { children: ReactNode }) {
  return <WatchIdentity value="fixture-user">{children}</WatchIdentity>;
}

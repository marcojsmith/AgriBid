import { useAuth, SignUp as ClerkSignUp } from "@clerk/clerk-react";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Navigate, useSearchParams } from "react-router-dom";

import { ContinuingTo } from "@/components/auth/ContinuingTo";
import { NeedList } from "@/components/auth/NeedList";
import { LoadingPage } from "@/components/LoadingIndicator";
import {
  isSellPath,
  NO_DEPOSIT,
  registrationReturnPath,
  safeCallbackPath,
} from "@/lib/registrationCopy";

/**
 * Sign-up page (`/sign-up`, design `register-r2`): "Continuing to Lot 3 · New
 * Holland T6070" when the buyer came from a lot, what they will need to bid,
 * then Clerk's embedded sign-up form. Once the account exists the buyer goes to
 * `/register?callbackUrl=…`, where the registration steps ask for their ID
 * details and then return them to the lot. "Sign in" goes to `/login`,
 * keeping the `callbackUrl`.
 *
 * @returns The sign-up page
 */
export default function SignUp() {
  const { isSignedIn, isLoaded } = useAuth();
  const [searchParams] = useSearchParams();
  const settings = useQuery(api.admin.platformSettings.getPlatformSettings);

  const callback = safeCallbackPath(searchParams.get("callbackUrl"));
  const query = callback ? `?callbackUrl=${encodeURIComponent(callback)}` : "";
  const registerTarget = `/register${query}`;
  // Selling needs the ID check only, so there is no deposit to wait for.
  const deposit = isSellPath(registrationReturnPath(callback))
    ? NO_DEPOSIT
    : settings?.deposit;

  if (!isLoaded) {
    return <LoadingPage message="Authenticating..." />;
  }

  if (isSignedIn) {
    return <Navigate to={registerTarget} replace />;
  }

  return (
    <div className="mx-auto mt-4 mb-16 flex w-full max-w-form flex-col gap-4 sm:mt-10">
      <ContinuingTo callbackUrl={callback} />
      {/* Until the setting arrives the longest list holds the space, unseen. */}
      <div className={deposit ? undefined : "invisible"}>
        <NeedList deposit={deposit ?? { enabled: true, amount: 0 }} />
      </div>
      <ClerkSignUp
        routing="hash"
        forceRedirectUrl={registerTarget}
        signInUrl={`/login${query}`}
        signInFallbackRedirectUrl={callback ?? "/"}
      />
    </div>
  );
}

import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Navigate } from "react-router-dom";

import { LoadingPage } from "@/components/LoadingIndicator";
import { useRegisterParams } from "@/hooks/useRegisterParams";
import { useRememberLot } from "@/hooks/useRememberLot";
import { entryStep, type Registration } from "@/lib/registrationCopy";

import { RegisterStart } from "./RegisterStart";

/**
 * Whether the buyer has saved anything towards registering.
 *
 * @param registration - The buyer's registration
 * @returns False only for a buyer who has not started
 */
function hasBegun(registration: Registration): boolean {
  const { eligibility, details, documents } = registration;
  return (
    eligibility.kind !== "incomplete" ||
    eligibility.step > 1 ||
    details.idType !== undefined ||
    documents.length > 0
  );
}

/**
 * `/register`: a buyer who has not started sees what they will need; anyone
 * else goes to the first step they haven't finished, or to the status page
 * once submitted. Keeps `?callbackUrl=`, and when that is a lot page asks the
 * server to remember the lot so approval can lead back to it.
 *
 * @returns The start screen, a redirect, or a loading state
 */
export default function RegisterIndex() {
  const registration = useQuery(api.registration.getMyRegistration);
  const { callbackUrl, path } = useRegisterParams();
  useRememberLot(callbackUrl, registration);

  if (!registration) return <LoadingPage message="Loading registration..." />;
  if (!hasBegun(registration)) {
    return <RegisterStart deposit={registration.depositSettings} />;
  }
  return <Navigate to={path(entryStep(registration))} replace />;
}

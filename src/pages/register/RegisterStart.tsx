import { Link } from "react-router-dom";

import { NeedList } from "@/components/auth/NeedList";
import { Button } from "@/components/ui/button";
import { useRegisterParams } from "@/hooks/useRegisterParams";
import {
  isSellPath,
  NO_DEPOSIT,
  type Registration,
} from "@/lib/registrationCopy";

import { RegisterLayout } from "./RegisterLayout";

/**
 * The start screen of `/register` for a buyer who has saved nothing yet: what
 * they need, and one "Start" button to the first step. Someone on their way to
 * sell needs the ID check only, so no deposit is listed.
 *
 * @param props - Component props
 * @param props.deposit - The deposit setting
 * @returns The start screen
 */
export function RegisterStart({
  deposit,
}: {
  deposit: Registration["depositSettings"];
}) {
  const { callbackUrl, path } = useRegisterParams();
  const selling = isSellPath(callbackUrl);
  return (
    <RegisterLayout
      callbackUrl={callbackUrl}
      title={selling ? "Check your ID" : "Register to bid"}
    >
      <NeedList deposit={selling ? NO_DEPOSIT : deposit} className="mb-6" />
      <Button asChild className="w-full">
        <Link to={path("details")}>Start</Link>
      </Button>
    </RegisterLayout>
  );
}

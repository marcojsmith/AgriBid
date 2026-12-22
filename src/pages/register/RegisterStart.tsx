import { Link } from "react-router-dom";

import { NeedList } from "@/components/auth/NeedList";
import { Button } from "@/components/ui/button";
import { useRegisterParams } from "@/hooks/useRegisterParams";
import type { Registration } from "@/lib/registrationCopy";

import { RegisterLayout } from "./RegisterLayout";

/**
 * The start screen of `/register` for a buyer who has saved nothing yet: what
 * they need, and one "Start" button to the first step.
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
  return (
    <RegisterLayout callbackUrl={callbackUrl} title="Register to bid">
      <NeedList deposit={deposit} className="mb-6" />
      <Button asChild className="w-full">
        <Link to={path("details")}>Start</Link>
      </Button>
    </RegisterLayout>
  );
}

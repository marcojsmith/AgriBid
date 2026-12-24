import type { ComponentProps } from "react";
import { ChevronDown, User } from "lucide-react";

import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { initialsOf } from "@/lib/initials";
import type { UserDataWithProfile } from "@/types/auth";

type AccountTriggerProps = ComponentProps<typeof Button> & {
  userData: UserDataWithProfile | null | undefined;
  isLoadingProfile: boolean;
  isVerified: boolean;
  kycStatus: string | undefined;
};

/**
 * The header's account button: verification badge, name and avatar. It is
 * shown before the account menu has loaded and is the menu's trigger
 * afterwards.
 *
 * @param props - Button props, plus what the button shows
 * @param props.userData - The signed-in user
 * @param props.isLoadingProfile - Disables the button and shows placeholders
 * @param props.isVerified - Whether the identity is verified
 * @param props.kycStatus - Verification status, for the badge label
 * @returns The button
 */
export function AccountTrigger({
  userData,
  isLoadingProfile,
  isVerified,
  kycStatus,
  ...props
}: AccountTriggerProps) {
  const name = userData?.name?.trim() ?? "";
  const displayName = name.length > 0 ? name : "User";
  const initials = initialsOf(name, userData?.email ?? undefined);
  return (
    <Button
      variant="ghost"
      className="gap-2 px-2 hover:bg-primary/5 h-12 rounded-md group"
      disabled={isLoadingProfile}
      {...props}
    >
      <div className="flex-col items-end hidden sm:flex">
        <div className="flex items-center gap-1.5">
          {isLoadingProfile ? (
            <div className="h-4 w-12 bg-muted animate-pulse rounded" />
          ) : isVerified ? (
            <Badge
              variant="secondary"
              className="h-4 px-1 text-[8px] font-semibold bg-success/10 text-success border-success/20"
            >
              Verified
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="h-4 px-1 text-[8px] font-semibold bg-warning/10 text-warning border-warning/20"
            >
              {kycStatus === "pending" ? "Pending Review" : "Unverified"}
            </Badge>
          )}
        </div>
        <span className="text-sm font-bold text-primary leading-none mt-1">
          {isLoadingProfile ? "Loading..." : displayName}
        </span>
      </div>
      <span className="sr-only sm:hidden">Account menu</span>
      <div
        data-slot="avatar"
        className="size-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-sm font-bold"
      >
        {isLoadingProfile ? (
          <LoadingIndicator size="sm" />
        ) : initials ? (
          <span aria-hidden="true">{initials}</span>
        ) : (
          <User aria-hidden="true" className="h-4 w-4" />
        )}
      </div>
      <ChevronDown
        aria-hidden="true"
        className="hidden sm:block h-4 w-4 text-muted-foreground group-data-[state=open]:rotate-180 transition-transform"
      />
    </Button>
  );
}

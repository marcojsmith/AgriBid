import type { PanelEligibility } from "@/components/ds/BidPanel";
import type { LotStickyAction } from "@/components/lot/LotStickyBar";
import type { LotBidFlow } from "@/hooks/useLotBid";
import {
  registrationSticky,
  type RegistrationBlock,
  type viewerState,
} from "@/lib/lotPage";

/** What {@link lotStickyAction} chooses from. */
interface LotStickyActionInput {
  isSeller: boolean;
  viewer: ReturnType<typeof viewerState>;
  /** Sign-in is loading for a browser that was signed in. */
  guestHeld: boolean;
  eligibility: PanelEligibility;
  registration: RegistrationBlock | undefined;
  registerHref: string;
  registrationHref: string;
  registrationStatusHref: string;
  minimum: number;
  startBid: LotBidFlow["startBid"];
}

/**
 * The call to action on the phone sticky bar.
 *
 * @param input - The viewer's standing on the lot and the targets
 * @param input.isSeller - The viewer sells this lot
 * @param input.viewer - The viewer's position
 * @param input.guestHeld - Leaves the guest action out while sign-in loads
 * @param input.eligibility - Whether the viewer may bid
 * @param input.registration - What blocks registration, if anything
 * @param input.registerHref - Account creation link
 * @param input.registrationHref - Registration link
 * @param input.registrationStatusHref - Registration status link
 * @param input.minimum - The next minimum bid
 * @param input.startBid - Opens the confirm sheet
 * @returns The action, or `null` for the seller, while eligibility loads and
 * while a guest action is held
 */
export function lotStickyAction({
  isSeller,
  viewer,
  guestHeld,
  eligibility,
  registration,
  registerHref,
  registrationHref,
  registrationStatusHref,
  minimum,
  startBid,
}: LotStickyActionInput): LotStickyAction | null {
  const registrationCta = registration
    ? registrationSticky(registration)
    : undefined;

  const scrollToPanel = () => {
    document
      .getElementById("bidding-panel")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return isSeller || (viewer === "guest" && guestHeld)
    ? null
    : viewer === "guest"
      ? { kind: "link", href: registerHref, label: "Register to bid" }
      : eligibility.kind === "loading"
        ? null
        : registration
          ? {
              kind: "link",
              href:
                registration.kind === "incomplete"
                  ? registrationHref
                  : registration.kind === "suspended"
                    ? "/support"
                    : registrationStatusHref,
              label: registrationCta?.cta ?? "Continue",
              ctaVariant: registrationCta?.ctaVariant,
            }
          : viewer === "leading"
            ? { kind: "raise", onRaise: scrollToPanel }
            : {
                kind: "bid",
                amount: minimum,
                onBid: () => {
                  startBid(minimum);
                },
              };
}

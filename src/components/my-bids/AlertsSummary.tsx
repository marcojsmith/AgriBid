import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { Bell, BellOff } from "lucide-react";
import { Link } from "react-router-dom";

import { AddToHomeScreenSheet } from "@/components/ds/AddToHomeScreenSheet";
import { showToast } from "@/components/ds/showToast";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePushStatus, type PushState } from "@/hooks/usePushStatus";
import {
  outbidAlertsAllowed,
  WATCHED_ALERTS_ON_PATCH,
  watchedAlertsAny,
} from "@/lib/account";
import { ALERTS_ON_MESSAGE } from "@/lib/auctionRules";

/** What the row says and which button it offers. */
interface AlertView {
  title: string;
  text: string;
  action?: "turn-on" | "install";
  /** Alerts will arrive: shows the ringing bell. */
  on?: boolean;
}

/**
 * The truth about outbid alerts for this phone, from the admin switch, the
 * browser and the saved preferences, in that order.
 *
 * @param input - What is known
 * @param input.paused - The admin has switched watched-lot alerts off
 * @param input.phone - This browser's push state
 * @param input.outbid - The preferences allow outbid alerts
 * @param input.closing - The preferences allow the 1-hour alert
 * @returns What to show
 */
function alertView(input: {
  paused: boolean;
  phone: Exclude<PushState, "loading">;
  outbid: boolean;
  closing: boolean;
}): AlertView {
  if (input.paused) {
    return {
      title: "Alerts are paused",
      text: "We won't alert you if you're outbid. Check My bids.",
    };
  }
  switch (input.phone) {
    case "blocked":
      return {
        title: "Alerts blocked in your browser",
        text: "Allow notifications for AgriBid in your browser settings, then come back. Until then, check My bids.",
      };
    case "install":
      return {
        title: "Alerts need the Home Screen app",
        text: "On iPhone, add AgriBid to your Home Screen first. Until then, check My bids.",
        action: "install",
      };
    case "unsupported":
      return {
        title: "Alerts not available on this device",
        text: "Check My bids to see if you're outbid.",
      };
    case "off":
      return {
        title: "Alerts off on this phone",
        text: "We can't alert you if you're outbid.",
        action: "turn-on",
      };
    case "on":
      if (!input.outbid) {
        return {
          title: "Outbid alerts off",
          text: "You turned them off.",
          action: "turn-on",
        };
      }
      return {
        title: "Alerts on for this phone",
        on: true,
        // The server drops watched-lot pushes in quiet hours.
        text: input.closing
          ? "If you're outbid, and 1 hour before close. Not sent 21:00 to 06:00."
          : "If you're outbid. Not sent 21:00 to 06:00.",
      };
  }
}

/**
 * Whether this phone will get an alert when the buyer is outbid, what to do if
 * not, and a link to the settings. Never promises an alert while the admin
 * switch is off or this browser cannot receive one.
 *
 * @returns The summary row, or a skeleton while the state loads
 */
export function AlertsSummary() {
  const prefs = useQuery(api.userPreferences.getMyPreferences);
  const settings = useQuery(api.admin.platformSettings.getPlatformSettings);
  const update = useMutation(api.userPreferences.updateMyPreferences);
  const push = usePushStatus();
  const [installOpen, setInstallOpen] = useState(false);

  if (
    prefs === undefined ||
    settings === undefined ||
    push.state === "loading"
  ) {
    return <Skeleton className="h-12 w-full" />;
  }

  const outbid = outbidAlertsAllowed(prefs);
  const phone = push.state;
  const view = alertView({
    paused: !settings.watchAlertsEnabled,
    phone,
    outbid,
    // Outbid off leaves only the 1-hour alert, so this reads it alone.
    closing: watchedAlertsAny({ ...prefs, notificationsBidOutbid: false }),
  });
  const Icon = view.on ? Bell : BellOff;

  const turnOn = async () => {
    try {
      // First, while the tap still counts as the gesture the browser needs.
      if (phone !== "on") {
        const result = await push.turnOn();
        if (result === "failed") {
          showToast("Couldn't turn on alerts. Try again.", "error");
        }
        if (result !== "on") return;
      }
      if (!outbid) await update(WATCHED_ALERTS_ON_PATCH);
      showToast(ALERTS_ON_MESSAGE);
    } catch {
      showToast("Couldn't turn on alerts. Try again.", "error");
    }
  };

  return (
    <div className="flex items-start gap-3">
      <Icon aria-hidden="true" className="mt-0.5 size-[18px] text-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-body font-semibold">{view.title}</p>
        <p className="text-sm text-muted-foreground">{view.text}</p>
        {view.action === "turn-on" ? (
          <Button
            type="button"
            className="mt-2"
            disabled={push.busy}
            onClick={() => {
              void turnOn();
            }}
          >
            Turn on
          </Button>
        ) : null}
        {view.action === "install" ? (
          <Button
            type="button"
            variant="outline"
            className="mt-2"
            onClick={() => {
              setInstallOpen(true);
            }}
          >
            Show me how
          </Button>
        ) : null}
      </div>
      <Link
        to="/account/notifications"
        className="inline-flex min-h-11 items-center text-body font-semibold text-primary underline"
      >
        Change
      </Link>
      <AddToHomeScreenSheet
        open={installOpen}
        onOpenChange={setInstallOpen}
        title="Get alerts on iPhone"
        thenDo={
          <>
            tap <b>Turn on</b> in My bids
          </>
        }
      />
    </div>
  );
}

import { useCallback, useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "convex/_generated/api";

import { showToast } from "@/components/ds/showToast";
import {
  ALERTS_ON_MESSAGE,
  WATCHING_CLOSING_MESSAGE,
  WATCHING_MESSAGE,
  WATCHING_OUTBID_MESSAGE,
  WATCHING_SAVED_MESSAGE,
} from "@/lib/auctionRules";
import { ensurePushSubscription } from "@/lib/ensurePushSubscription";
import { browserNeedsHomeScreenInstall } from "@/lib/homeScreen";
import { closingAlertsAllowed, outbidAlertsAllowed } from "@/lib/account";
import { currentSubscription, pushSupported } from "@/lib/push";
import { requestReminderPermission } from "@/lib/reminders";

/** localStorage key remembering when the visitor last said "Not now". */
const DISMISSED_KEY = "agribid.watchAlertsPromptDismissedAt";
/** How long a "Not now" keeps the prompt away. */
const DISMISS_MS = 30 * 24 * 3_600_000;

/** The last "Not now" when storage cannot hold it. */
let dismissedInMemory = 0;

/** Forgets a "Not now" held in memory (for tests). */
export function resetDismissalMemory(): void {
  dismissedInMemory = 0;
}

/**
 * Whether the visitor dismissed the prompt within the last 30 days. Where
 * storage is blocked, a "Not now" is remembered until the page reloads.
 *
 * @returns True while a recent "Not now" is remembered
 */
function recentlyDismissed(): boolean {
  let stored = 0;
  try {
    stored = Number(localStorage.getItem(DISMISSED_KEY));
  } catch {
    // Storage blocked: only the memory copy counts.
  }
  const at = Math.max(Number.isFinite(stored) ? stored : 0, dismissedInMemory);
  return at > 0 && Date.now() - at < DISMISS_MS;
}

/** Remembers a "Not now" (best effort). */
function rememberDismissal(): void {
  try {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
  } catch {
    dismissedInMemory = Date.now();
  }
}

/** Props for the `PermissionPrompt` the page renders. */
export interface WatchAlertsPromptProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAllow: () => void;
  description: string;
  allowLabel: string;
  returnFocusTo: HTMLElement | null;
}

/** What {@link useWatchAlerts} gives a page. */
export interface WatchAlerts {
  /**
   * Call after a heart tap turned watching ON. Returns the toast text, which
   * promises alerts only when they will actually be sent, and opens the
   * permission prompt when the browser still has to be asked.
   */
  afterWatch: (returnTo?: Element | null) => Promise<string>;
  /**
   * Call after an accepted bid. Opens the permission prompt when alerts would
   * really be sent and this phone is not subscribed yet, unless the buyer
   * said "Not now" recently. Focus goes to `returnTo` when it closes.
   */
  afterBid: (returnTo?: HTMLElement | null) => Promise<void>;
  /**
   * True after a bid on an iPhone outside the Home Screen app, where only a
   * quiet line is shown.
   */
  installHint: boolean;
  /** Spread onto the page's `PermissionPrompt`. */
  promptProps: WatchAlertsPromptProps;
}

/** Which action the open prompt follows. */
type PromptReason = "watch" | "bid";

/**
 * Watched-lot alerts for a page where a lot can be hearted or bid on: makes
 * sure this browser can receive the outbid and closing-soon pushes. Needs the
 * admin `watchAlertsEnabled` setting; where push is unsupported or iOS needs
 * the Home Screen install it never opens a sheet. "Subscribed" means this
 * phone, not another of the buyer's devices.
 *
 * @returns The `afterWatch` and `afterBid` actions and the prompt props
 */
export function useWatchAlerts(): WatchAlerts {
  const { isAuthenticated } = useConvexAuth();
  const settings = useQuery(api.admin.platformSettings.getPlatformSettings);
  const vapidKey = useQuery(api.push.getVapidPublicKey, {});
  const hasSubscription = useQuery(
    api.push.hasMySubscription,
    isAuthenticated ? {} : "skip"
  );
  const prefs = useQuery(
    api.userPreferences.getMyPreferences,
    isAuthenticated ? {} : "skip"
  );
  const saveSubscription = useMutation(api.push.saveSubscription);
  const [prompt, setPrompt] = useState<PromptReason | null>(null);
  // The description and button stay put while the sheet animates closed.
  const [reason, setReason] = useState<PromptReason>("watch");
  const [installHint, setInstallHint] = useState(false);
  const [returnFocusTo, setReturnFocusTo] = useState<HTMLElement | null>(null);
  const enabled = settings?.watchAlertsEnabled === true;
  const loaded = hasSubscription !== undefined && prefs !== undefined;
  // Account -> Notifications "Watched lots" and the retired outbid and ending
  // settings decide what is sent. No saved row means both.
  const wantsOutbid = outbidAlertsAllowed(prefs);
  const wantsClosing = closingAlertsAllowed(prefs);
  const promise = wantsOutbid
    ? wantsClosing
      ? WATCHING_MESSAGE
      : WATCHING_OUTBID_MESSAGE
    : wantsClosing
      ? WATCHING_CLOSING_MESSAGE
      : WATCHING_SAVED_MESSAGE;

  const openPrompt = useCallback((next: PromptReason, returnTo: Element) => {
    setReturnFocusTo(
      returnTo instanceof HTMLElement && returnTo !== document.body
        ? returnTo
        : null
    );
    setReason(next);
    setPrompt(next);
  }, []);

  /** Subscribes and saves; false when the browser or server refused. */
  const subscribe = useCallback(async (): Promise<boolean> => {
    if (typeof vapidKey !== "string") return false;
    try {
      await ensurePushSubscription(vapidKey, saveSubscription);
      return true;
    } catch {
      return false;
    }
  }, [vapidKey, saveSubscription]);

  /**
   * Whether a push would reach this phone for this buyer. A browser
   * subscription may have been left by another account, so it is saved for the
   * current user first; a failed save counts as not subscribed.
   */
  const subscribedHere = useCallback(async (): Promise<boolean> => {
    if (Notification.permission !== "granted") return false;
    try {
      const local = await currentSubscription();
      if (local === null) return false;
      await saveSubscription(local);
      return true;
    } catch {
      return false;
    }
  }, [saveSubscription]);

  const afterWatch = useCallback(
    async (returnTo?: Element | null): Promise<string> => {
      // Read before any wait: the heart that was tapped.
      const opener = returnTo ?? document.activeElement ?? document.body;
      if (
        !enabled ||
        !loaded ||
        promise === WATCHING_SAVED_MESSAGE ||
        !pushSupported() ||
        browserNeedsHomeScreenInstall() ||
        typeof vapidKey !== "string"
      ) {
        return WATCHING_SAVED_MESSAGE;
      }
      if (await subscribedHere()) return promise;
      if (Notification.permission === "granted") {
        // With a subscription elsewhere, the buyer may have turned this phone
        // off on purpose: a heart tap does not turn it back on.
        if (hasSubscription) return WATCHING_SAVED_MESSAGE;
        return (await subscribe()) ? promise : WATCHING_SAVED_MESSAGE;
      }
      if (Notification.permission === "default" && !recentlyDismissed()) {
        openPrompt("watch", opener);
      }
      return WATCHING_SAVED_MESSAGE;
    },
    [
      enabled,
      loaded,
      vapidKey,
      subscribedHere,
      promise,
      hasSubscription,
      subscribe,
      openPrompt,
    ]
  );

  const afterBid = useCallback(
    async (returnTo?: HTMLElement | null): Promise<void> => {
      if (!enabled || !loaded || !wantsOutbid) return;
      if (typeof vapidKey !== "string") return;
      if (browserNeedsHomeScreenInstall()) {
        setInstallHint(true);
        return;
      }
      if (!pushSupported() || Notification.permission === "denied") return;
      if (recentlyDismissed() || (await subscribedHere())) return;
      openPrompt("bid", returnTo ?? document.body);
    },
    [enabled, loaded, wantsOutbid, vapidKey, subscribedHere, openPrompt]
  );

  const onAllow = useCallback(() => {
    setPrompt(null);
    void (async () => {
      const permission = await requestReminderPermission();
      if (permission !== "granted") {
        // Asked and not granted: do not ask again after the next bid.
        rememberDismissal();
        return;
      }
      if (await subscribe()) {
        showToast(reason === "bid" ? ALERTS_ON_MESSAGE : promise);
      } else toast.error("Couldn't turn on alerts. Try again.");
    })();
  }, [subscribe, promise, reason]);

  return {
    afterWatch,
    afterBid,
    installHint,
    promptProps: {
      open: prompt !== null,
      onOpenChange: (open) => {
        if (open) return;
        setPrompt(null);
        rememberDismissal();
      },
      onAllow,
      description:
        reason === "bid"
          ? "Your bid is placed. Want an alert if you're outbid?"
          : wantsOutbid && wantsClosing
            ? "Get an alert 1 hour before close and if you're outbid?"
            : wantsOutbid
              ? "Get an alert if you're outbid?"
              : "Get an alert 1 hour before close?",
      allowLabel: "Allow alerts",
      returnFocusTo,
    },
  };
}

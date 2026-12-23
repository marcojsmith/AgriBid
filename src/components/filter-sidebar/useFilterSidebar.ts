import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery } from "convex/react";
import { useSearchParams } from "react-router-dom";
import { api } from "convex/_generated/api";
import { toast } from "sonner";

import { useSession } from "@/lib/auth-client";

import {
  DEFAULT_STATUS_FILTER,
  getDefaultFilters,
  hasActiveFilters,
  mergePreferencesWithUrlFilters,
  parseUrlFilters,
  toPreferenceUpdate,
} from "./filterHelpers";
import type { LocalFilters } from "./filterTypes";

/**
 * Options for {@link useFilterSidebar}.
 */
export interface UseFilterSidebarOptions {
  /**
   * Invoked after filters are reset, used to close the mobile overlay.
   */
  onClose?: () => void;
}

/**
 * The URL with every filter cleared: the search text and the all-lots view
 * stay, so resetting never leaves the results page.
 *
 * @param current - The current search params
 * @returns The params to keep
 */
function withoutFilters(current: URLSearchParams): URLSearchParams {
  const kept = new URLSearchParams();
  for (const key of ["q", "lots"]) {
    const value = current.get(key);
    if (value) kept.set(key, value);
  }
  return kept;
}

/**
 * Owns the sidebar's filter state and keeps it in sync with the URL and the
 * signed-in user's saved default filters.
 *
 * @param options - Hook options.
 * @param options.onClose - Callback invoked when the filters are reset.
 * @returns An object with:
 * - `filters` — the current filter values.
 * - `activeMakes` — manufacturers available to filter by.
 * - `hasFilters` — whether any filter narrows the results.
 * - `isSignedIn` — whether a session exists, gating the defaults actions.
 * - `pendingDefaultsAction` — "save" or "clear" while a defaults mutation runs.
 * - `updateParam(key, value)` — updates a single filter.
 * - `resetFilters()` — clears filters and URL params, keeping `q` and `lots`.
 * - `saveDefaults()` — persists the current filters as the user's defaults.
 * - `clearDefaults()` — clears the saved defaults and resets the filters.
 */
export function useFilterSidebar({ onClose }: UseFilterSidebarOptions = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeMakes = useQuery(api.auctions.getActiveMakes) ?? [];
  const { data: session } = useSession();
  const preferences = useQuery(
    api.userPreferences.getMyPreferences,
    session ? {} : "skip"
  );
  const updateMyPreferences = useMutation(
    api.userPreferences.updateMyPreferences
  );

  const prefsAppliedRef = useRef<boolean>(false);
  // Tracks whether the next searchParams change was triggered locally (filter
  // change or reset) so the external-navigation sync effect can skip it.
  const isLocalUpdateRef = useRef<boolean>(true);
  // Set while saved defaults are being written to the URL, which must replace
  // the history entry so that Back leaves the page in one press.
  const fromPreferencesRef = useRef(false);
  // Track the current user ID to detect user switches
  const lastUserIdRef = useRef<string | undefined>(session?.user.id);

  // Always-current reference to searchParams used inside the local→URL effect
  // to avoid adding searchParams to its dependency array (which would cause it
  // to fire on external navigations and overwrite the URL with stale filters).
  const searchParamsRef = useRef(searchParams);
  useEffect(() => {
    searchParamsRef.current = searchParams;
  }, [searchParams]);

  // Stable string representation used as a dep for the preferences effect.
  const searchParamsString = searchParams.toString();

  // Initialize filters from search params only (preferences handled in effect).
  // Use the normalizer to ensure valid initial state.
  const [filters, setFilters] = useState<LocalFilters>(() =>
    parseUrlFilters(searchParams)
  );
  // Tracks which defaults action is in flight so labels reflect it
  const [pendingDefaultsAction, setPendingDefaultsAction] = useState<
    "save" | "clear" | null
  >(null);

  // Sync filters → URL whenever filters change locally.
  // Uses searchParamsRef so it does not run on external URL changes.
  useEffect(() => {
    const currentParams = searchParamsRef.current;
    const newParams = new URLSearchParams(currentParams.toString());
    (Object.entries(filters) as [string, string][]).forEach(([key, value]) => {
      if (value && !(key === "status" && value === DEFAULT_STATUS_FILTER)) {
        newParams.set(key, value);
      } else {
        newParams.delete(key);
      }
    });
    if (newParams.toString() !== currentParams.toString()) {
      isLocalUpdateRef.current = true;
      // Cleared only on a write: this effect also runs, with nothing to write,
      // between the preferences arriving and their filters rendering.
      setSearchParams(
        newParams,
        fromPreferencesRef.current ? { replace: true } : undefined
      );
      fromPreferencesRef.current = false;
    }
  }, [filters, setSearchParams]);

  // Sync URL → filters when the URL changes due to external navigation
  // (e.g. browser back/forward). Skips updates caused by local filter changes.
  useEffect(() => {
    if (isLocalUpdateRef.current) {
      isLocalUpdateRef.current = false;
      return;
    }
    // Use the normalizer to ensure valid state from URL
    setFilters(parseUrlFilters(searchParams));
  }, [searchParams]);

  // Reset preferences state when user changes
  useEffect(() => {
    const currentUserId = session?.user.id;
    if (currentUserId !== lastUserIdRef.current) {
      lastUserIdRef.current = currentUserId;
      // Reset the applied flag so preferences are re-applied for the new user
      prefsAppliedRef.current = false;
      isLocalUpdateRef.current = false;
    }
  }, [session?.user.id]);

  // Apply saved preferences once when they arrive (only if not yet applied).
  // Uses searchParamsRef to avoid stale closures; searchParamsString ensures
  // the effect re-fires when the URL changes after preferences load.
  useLayoutEffect(() => {
    if (preferences && !prefsAppliedRef.current) {
      prefsAppliedRef.current = true;
      // The all-lots and category views show what their link promised.
      const url = searchParamsRef.current;
      if (url.get("lots") === "all" || url.get("category")) return;
      fromPreferencesRef.current = true;
      setFilters(
        mergePreferencesWithUrlFilters(parseUrlFilters(url), preferences)
      );
    }
  }, [preferences, searchParamsString]);

  const updateParam = useCallback((key: keyof LocalFilters, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }, []);

  const resetFilters = useCallback(() => {
    prefsAppliedRef.current = true;
    isLocalUpdateRef.current = true;
    setSearchParams(withoutFilters(searchParams));
    setFilters(getDefaultFilters());
    onClose?.();
  }, [onClose, searchParams, setSearchParams]);

  const saveDefaults = useCallback(async () => {
    if (!session || pendingDefaultsAction !== null) return;
    setPendingDefaultsAction("save");
    try {
      await updateMyPreferences(toPreferenceUpdate(filters));
      toast.success("Default filters saved");
    } catch {
      toast.error("Failed to save default filters");
    } finally {
      setPendingDefaultsAction(null);
    }
  }, [filters, pendingDefaultsAction, session, updateMyPreferences]);

  const clearDefaults = useCallback(async () => {
    if (!session || pendingDefaultsAction !== null) return;
    setPendingDefaultsAction("clear");
    try {
      await updateMyPreferences({
        defaultStatusFilter: undefined,
        defaultMake: undefined,
        defaultMinYear: undefined,
        defaultMaxYear: undefined,
        defaultMinPrice: undefined,
        defaultMaxPrice: undefined,
        defaultMaxHours: undefined,
      });
      prefsAppliedRef.current = true;
      isLocalUpdateRef.current = true;
      setFilters(getDefaultFilters());
      setSearchParams(withoutFilters(searchParams));
      toast.success("Default filters cleared");
    } catch {
      toast.error("Failed to clear default filters");
    } finally {
      setPendingDefaultsAction(null);
    }
  }, [
    searchParams,
    session,
    pendingDefaultsAction,
    setSearchParams,
    updateMyPreferences,
  ]);

  // The category filter lives in the URL only.
  const hasCategory = Boolean(searchParams.get("category"));
  const hasFilters = useMemo(
    () => hasActiveFilters(filters) || hasCategory,
    [filters, hasCategory]
  );

  return {
    filters,
    activeMakes,
    hasFilters,
    isSignedIn: Boolean(session),
    pendingDefaultsAction,
    updateParam,
    resetFilters,
    saveDefaults,
    clearDefaults,
  };
}

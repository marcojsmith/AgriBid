import { useCallback, useState, useSyncExternalStore } from "react";

/** Longest delay `setTimeout` accepts; anything longer fires at once. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * A clock that only moves when told to, so an unrelated re-render cannot
 * change the answer ahead of the timer.
 *
 * @returns The clock, starting at the current time
 */
function createClock(): { read: () => number; tick: () => void } {
  let now = Date.now();
  return {
    read: () => now,
    tick: () => {
      now = Date.now();
    },
  };
}

/**
 * Track whether the clock has reached a timestamp, re-rendering when it does.
 *
 * @param time - Target timestamp in milliseconds; undefined counts as reached
 * @param lagMs - How long after `time` to re-render
 * @returns True once `time` has arrived
 */
export function useTimeReached(time: number | undefined, lagMs = 0): boolean {
  const [clock] = useState(createClock);

  const subscribe = useCallback(
    (onChange: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Re-armed for waits past the timer limit, and for a timer that fires
      // a moment before the clock gets there.
      const arm = () => {
        if (time === undefined) return;
        if (time <= Date.now()) {
          clock.tick();
          onChange();
          return;
        }
        timer = setTimeout(
          arm,
          Math.min(time - Date.now() + lagMs, MAX_TIMER_DELAY_MS)
        );
      };
      arm();
      return () => {
        clearTimeout(timer);
      };
    },
    [clock, time, lagMs]
  );

  return useSyncExternalStore(
    subscribe,
    () => time === undefined || time <= clock.read()
  );
}

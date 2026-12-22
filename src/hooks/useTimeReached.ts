import { useCallback, useState, useSyncExternalStore } from "react";

/** Longest delay `setTimeout` accepts; anything longer fires at once. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * A clock that only moves when its timer ticks it or the target changes, so an
 * unrelated re-render cannot change the answer ahead of the timer.
 *
 * @param target - The first target timestamp
 * @returns The clock, starting at the current time
 */
function createClock(target: number | undefined): {
  read: (time: number | undefined) => number;
  tick: () => void;
} {
  let now = Date.now();
  let lastTarget = target;
  const tick = () => {
    now = Date.now();
  };
  return {
    read: (time) => {
      if (!Object.is(time, lastTarget)) {
        lastTarget = time;
        tick();
      }
      return now;
    },
    tick,
  };
}

/**
 * Track whether the clock has reached a timestamp, re-rendering when it does.
 *
 * @param time - Target timestamp in milliseconds; undefined counts as reached,
 *   NaN never does
 * @param lagMs - How long after `time` to re-render
 * @returns True once `time` has arrived
 */
export function useTimeReached(time: number | undefined, lagMs = 0): boolean {
  const [clock] = useState(() => createClock(time));

  const subscribe = useCallback(
    (onChange: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Re-armed for waits past the timer limit, and for a timer that fires
      // a moment before the clock gets there.
      const arm = () => {
        // A NaN delay would fire at once and re-arm for ever.
        if (time === undefined || Number.isNaN(time)) return;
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

  return useSyncExternalStore(subscribe, () => {
    // Read first, so the clock also sees a change to undefined.
    const now = clock.read(time);
    return time === undefined || time <= now;
  });
}

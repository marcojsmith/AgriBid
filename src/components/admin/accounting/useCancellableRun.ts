import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from "react";

/**
 * State for a job that loops over pages in the browser: only the newest run may
 * write, and leaving the screen or cancelling ends it.
 *
 * @returns The state, `begin` (gives the run's `isCurrent` and its `publish`)
 * and `stop`. All three writes also take a function of the previous state.
 */
export function useCancellableRun<State>() {
  const [state, setState] = useState<State | null>(null);
  const latest = useRef(0);

  useEffect(
    () => () => {
      // Leaving the screen ends the run: its pages are ignored from here on.
      latest.current += 1;
    },
    []
  );

  const stop = useCallback((next: SetStateAction<State | null>) => {
    latest.current += 1;
    setState(next);
  }, []);

  const begin = useCallback((first: SetStateAction<State | null>) => {
    const run = ++latest.current;
    setState(first);
    const isCurrent = () => latest.current === run;
    return {
      isCurrent,
      publish: (next: SetStateAction<State | null>) => {
        if (isCurrent()) setState(next);
      },
    };
  }, []);

  return { state, begin, stop };
}

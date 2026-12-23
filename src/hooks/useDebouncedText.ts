import { useCallback, useEffect, useState } from "react";

/** A text box value with a copy that waits for a pause in typing. */
export interface DebouncedText {
  /** What the box shows. */
  text: string;
  /** The text to act on: it follows `text` after a quiet spell. */
  settled: string;
  /** For keystrokes. Blank text settles at once. */
  type: (next: string) => void;
  /** Sets both at once, dropping any pending keystroke. */
  replace: (next: string) => void;
}

/**
 * Keeps a text box instant while the value sent to a query waits for a pause.
 *
 * @param initial - The starting text, already settled
 * @param delayMs - Quiet time before typed text settles
 * @returns The shown text, the settled text and their setters
 */
export function useDebouncedText(
  initial: string,
  delayMs: number
): DebouncedText {
  const [text, setText] = useState(initial);
  const [settled, setSettled] = useState(initial);

  useEffect(() => {
    if (text === settled) return;
    const timer = setTimeout(() => {
      setSettled(text);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [text, settled, delayMs]);

  const type = useCallback((next: string) => {
    setText(next);
    if (next.trim() === "") setSettled(next);
  }, []);
  const replace = useCallback((next: string) => {
    setText(next);
    setSettled(next);
  }, []);

  return { text, settled, type, replace };
}

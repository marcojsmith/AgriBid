import { useRef, useState } from "react";

/**
 * Which dialog of a section is open, and where focus goes when it closes: the
 * add button, or the Revoke button after backing out of a revoke.
 *
 * @returns The dialog state, its openers and the focus refs
 */
export function useSectionDialogs<T>() {
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<T | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const returnRef = useRef<HTMLElement | null>(null);

  return {
    adding,
    revoking,
    addRef,
    returnRef,
    openAdd: () => {
      setAdding(true);
    },
    closeAdd: () => {
      setAdding(false);
    },
    openRevoke: (item: T, opener: HTMLElement) => {
      returnRef.current = opener;
      setRevoking(item);
    },
    closeRevoke: (revoked: boolean) => {
      // The revoked row's button is about to go.
      if (revoked) returnRef.current = addRef.current;
      setRevoking(null);
    },
  };
}

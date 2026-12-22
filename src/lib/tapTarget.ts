/**
 * Grows the tap area of a small inline text link or button to 44px without
 * moving anything on screen: an invisible overlay reaching 12px above and
 * below the text.
 */
export const INLINE_TAP_TARGET =
  "relative after:absolute after:-inset-x-1 after:-inset-y-3";

/**
 * The same, 32px tall, for links stacked so closely that 44px areas would
 * cover each other.
 */
export const STACKED_TAP_TARGET =
  "relative after:absolute after:-inset-x-1 after:-inset-y-1.5";

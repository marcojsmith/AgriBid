import type { ClerkProviderProps } from "@clerk/clerk-react";

/** Clerk's `appearance` prop, taken from the provider so no extra package is needed. */
export type ClerkAppearance = NonNullable<ClerkProviderProps["appearance"]>;

/** Clerk's `localization` prop. */
export type ClerkLocalization = NonNullable<ClerkProviderProps["localization"]>;

/** The 48px button shared by the form's submit and social buttons. */
const buttonStyle = {
  height: "48px",
  borderRadius: "6px",
  fontSize: "var(--text-body)",
  fontWeight: 600,
  textTransform: "none",
} as const;

/**
 * Clerk's sign-in and sign-up forms, styled to match the app (design
 * `register-r2`): the theme's primary colour and 6px radius, Inter, a flat
 * bordered card, 52px inputs, 48px buttons and a Lora heading. Colours come
 * from the CSS tokens, so dark mode follows the theme.
 */
export const appearance: ClerkAppearance = {
  // Matches the `@layer` order in `index.css`: without it Clerk's unlayered
  // styles beat Tailwind 4's layered utilities.
  cssLayerName: "clerk",
  variables: {
    colorPrimary: "hsl(var(--primary))",
    // Clerk's text and inputs are dark by default, unreadable on the dark card.
    colorForeground: "hsl(var(--foreground))",
    colorMutedForeground: "hsl(var(--muted-foreground))",
    colorBackground: "hsl(var(--card))",
    colorInput: "hsl(var(--background))",
    colorInputForeground: "hsl(var(--foreground))",
    colorNeutral: "hsl(var(--foreground))",
    borderRadius: "6px",
    fontFamily:
      '"Inter Variable", "Inter", ui-sans-serif, system-ui, sans-serif',
  },
  elements: {
    // Style objects throughout, because Clerk's own styles outrank Tailwind
    // utility classes. Clerk also gives the card a fixed width; keep it inside
    // its container.
    rootBox: { width: "100%", minWidth: 0 },
    // The outer box carries Clerk's drop shadow; the card below is flat.
    cardBox: {
      width: "100%",
      maxWidth: "100%",
      borderRadius: "8px",
      boxShadow: "none",
    },
    card: {
      // Clerk pulls the card out by 1px, which clips its border.
      margin: 0,
      border: "1px solid hsl(var(--border))",
      borderRadius: "8px",
      boxShadow: "none",
      backgroundColor: "hsl(var(--card))",
    },
    headerTitle: {
      fontFamily: "var(--font-display)",
      fontSize: "var(--text-title-lg)",
      fontWeight: 600,
    },
    // Clerk caps inputs at 36px with `max-height`, which beats `height`.
    formFieldInput: { height: "52px", maxHeight: "52px", borderRadius: "6px" },
    // Dark only: Clerk's white text is unreadable on the light green
    // `primary` of the dark theme, so use the app's filled button.
    formButtonPrimary: {
      ...buttonStyle,
      ".dark &": {
        backgroundColor: "hsl(var(--btn))",
        color: "hsl(var(--btn-foreground))",
      },
      // Same hover as the app's `Button`.
      ".dark &:hover": { backgroundColor: "hsl(var(--btn) / 0.9)" },
    },
    // Dark only: Clerk fades the social button's label and border, which reads
    // as disabled on the dark card.
    socialButtonsBlockButton: {
      ...buttonStyle,
      ".dark &": {
        color: "hsl(var(--foreground))",
        border: "1px solid hsl(var(--border))",
      },
    },
    footerActionLink: {
      color: "hsl(var(--primary))",
      fontWeight: 600,
      textDecoration: "underline",
    },
  },
};

/** Owner-approved sign-in and sign-up copy. */
export const localization: ClerkLocalization = {
  signIn: {
    start: {
      title: "Sign in to bid",
      subtitle: "Welcome back.",
      actionText: "New to AgriBid?",
      actionLink: "Create an account",
    },
  },
  signUp: {
    start: {
      title: "Create your account",
      subtitle: "Then we ask for your ID details.",
      actionText: "Have an account?",
      actionLink: "Sign in",
    },
  },
  formFieldLabel__emailAddress: "Email address",
  formFieldInputPlaceholder__emailAddress: "you@example.co.za",
};

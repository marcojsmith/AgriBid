import { describe, expect, it } from "vitest";

import { appearance, localization } from "./clerkAppearance";

describe("clerkAppearance", () => {
  it("takes the primary colour from the CSS token", () => {
    expect(appearance.variables?.colorPrimary).toBe("hsl(var(--primary))");
    expect(appearance.variables?.borderRadius).toBe("6px");
  });

  it("takes text and input colours from the tokens, for dark mode", () => {
    expect(appearance.variables).toMatchObject({
      colorForeground: "hsl(var(--foreground))",
      colorMutedForeground: "hsl(var(--muted-foreground))",
      colorInput: "hsl(var(--background))",
      colorInputForeground: "hsl(var(--foreground))",
    });
  });

  it("puts Clerk in the CSS layer that index.css orders below utilities", () => {
    expect(appearance.cssLayerName).toBe("clerk");
  });

  // Style objects: Clerk's own styles outrank utility classes.
  it("styles the form to the design", () => {
    expect(appearance.elements).toMatchObject({
      card: { boxShadow: "none" },
      formFieldInput: {
        height: "52px",
        maxHeight: "52px",
        borderRadius: "6px",
      },
      cardBox: { boxShadow: "none" },
      formButtonPrimary: { height: "48px", textTransform: "none" },
      socialButtonsBlockButton: { height: "48px" },
      headerTitle: { fontFamily: "var(--font-display)" },
      footerActionLink: { textDecoration: "underline" },
    });
    for (const style of Object.values(appearance.elements ?? {})) {
      expect(typeof style).toBe("object");
    }
  });

  it("carries the owner-approved sign-in and sign-up copy", () => {
    expect(localization).toMatchObject({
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
    });
  });
});

describe("clerk appearance in dark", () => {
  it("overrides the submit and social buttons under `.dark` only", () => {
    expect(appearance.elements).toMatchObject({
      formButtonPrimary: {
        ".dark &": {
          backgroundColor: "hsl(var(--btn))",
          color: "hsl(var(--btn-foreground))",
        },
        ".dark &:hover": { backgroundColor: "hsl(var(--btn) / 0.9)" },
      },
      socialButtonsBlockButton: {
        ".dark &": { color: "hsl(var(--foreground))" },
      },
    });
    expect(appearance.elements).not.toHaveProperty(
      "socialButtonsBlockButton.color"
    );
  });
});

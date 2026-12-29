import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { ClerkProvider, useAuth } from "@clerk/clerk-react";
import { HelmetProvider } from "react-helmet-async";
import { Toaster } from "sonner";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";

import { ErrorBoundary } from "./components/ErrorBoundary";
import { WatchIdentityProvider } from "./contexts/WatchIdentity";
import { setUnsentWorkCheck } from "./lib/chunkReload";
import { appearance, localization } from "./lib/clerkAppearance";
import { startThemeSync } from "./lib/theme";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/lora/wght.css";
import "./index.css";
import App from "./App";

// Follow OS and other-tab theme changes on every page.
startThemeSync();

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);
// A stale-file reload waits for saves that are still on their way.
setUnsentWorkCheck(() => convex.connectionState().hasInflightRequests);

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <HelmetProvider>
      <ClerkProvider
        publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY}
        appearance={appearance}
        localization={localization}
      >
        <WatchIdentityProvider>
          <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
            <ErrorBoundary>
              <App />
              <Toaster position="top-center" richColors />
              <Analytics />
              <SpeedInsights />
            </ErrorBoundary>
          </ConvexProviderWithClerk>
        </WatchIdentityProvider>
      </ClerkProvider>
    </HelmetProvider>
  </StrictMode>
);

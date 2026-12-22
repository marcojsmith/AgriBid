import type { ReactNode } from "react";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";

import { buildCanonical, buildTitle } from "@/lib/seo";
import { cn } from "@/lib/utils";

import { HelpContact } from "./HelpContact";

const sections = [
  ["faq", "/faq", "FAQs"],
  ["contact", "/support", "Contact us"],
  ["tickets", "/support/tickets", "My tickets"],
] as const;

/**
 * Shared Help heading and route-based section navigation.
 * @param props - Component props.
 * @param props.active - The route represented by the active link.
 * @param props.signedIn - Whether the customer ticket tab is available.
 * @param props.children - The current Help tab content.
 * @returns The Help page frame.
 */
export function HelpLayout({
  active,
  signedIn,
  children,
}: {
  active: (typeof sections)[number][0];
  signedIn: boolean;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-266 px-4 pt-6 pb-12 lg:pt-10 lg:pb-16">
      <Helmet>
        <title>{buildTitle("Help")}</title>
        {active === "faq" ? (
          <>
            <meta
              name="description"
              content="Find help with bidding, payments, collection, selling and registration on AgriBid."
            />
            <link rel="canonical" href={buildCanonical("/faq")} />
          </>
        ) : (
          <meta name="robots" content="noindex" />
        )}
      </Helmet>
      <h1 className="mb-3 font-display text-2xl font-semibold lg:mb-4 lg:text-4xl">
        Help
      </h1>
      <HelpContact />
      <nav
        aria-label="Help sections"
        className="mb-6 flex flex-wrap gap-x-6 border-b border-border"
      >
        {sections.map(([id, href, label]) =>
          id !== "tickets" || signedIn ? (
            <Link
              key={id}
              to={href}
              aria-current={active === id ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center border-b-2 border-transparent font-semibold",
                active === id && "border-primary text-primary"
              )}
            >
              {label}
            </Link>
          ) : null
        )}
      </nav>
      {children}
    </div>
  );
}

import { useEffect, useState } from "react";
import { useConvexAuth, useQuery } from "convex/react";
import { Helmet } from "react-helmet-async";
import { api } from "convex/_generated/api";
import { ChevronDown, Link2, Search } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { HelpTopicList } from "@/components/ds/HelpTopicList";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { calculateBuyerTotal, premiumFromRate } from "@/lib/vat";
import { formatRand } from "@/lib/currency";
import { useVatRate } from "@/hooks/useVatRate";

import { faqTopics } from "../../convex/lib/helpTopics";
import { HelpLayout } from "./help/HelpLayout";

function FeeExample() {
  const settings = useQuery(api.admin.platformSettings.getPlatformSettings);
  const vatRatePct = useVatRate();
  if (settings === undefined || vatRatePct === undefined)
    return <LoadingIndicator size="sm" />;

  const { buyerPremiumPct } = settings;
  const bid = 400_000;
  const total = calculateBuyerTotal({
    bid,
    premium: premiumFromRate(bid, buyerPremiumPct / 100),
    vatRatePct,
  });
  const amounts = [
    ["Bid", total.bid],
    [`Buyer’s premium (${String(buyerPremiumPct)}%)`, total.premium],
    [`VAT on the premium (${String(vatRatePct)}%)`, total.vat],
  ] as const;
  return (
    <>
      <p className="mb-3 text-base">
        The default buyer’s premium is {buyerPremiumPct}%. AgriBid adds{" "}
        {vatRatePct}% VAT to the premium only.
      </p>
      <div className="rounded-md bg-primary-soft p-3">
        <p className="mb-2 text-sm text-muted-foreground">Worked example</p>
        <dl className="num">
          {amounts.map(([label, amount]) => (
            <div key={label} className="flex justify-between gap-2 py-1">
              <dt>{label}</dt>
              <dd className="font-semibold">{formatRand(amount)}</dd>
            </div>
          ))}
          <div className="mt-1 flex items-baseline justify-between gap-2 border-t border-border pt-2 font-bold">
            <dt>Total to pay</dt>
            <dd className="text-xl">{formatRand(total.total)}</dd>
          </div>
        </dl>
      </div>
    </>
  );
}

/**
 * Public Help landing page with searchable, linkable FAQ answers.
 * @returns The FAQ tab.
 */
export default function FAQ() {
  const { isAuthenticated } = useConvexAuth();
  const answers = useQuery(api.faq.getPublishedFaqs);
  const { hash } = useLocation();
  const [search, setSearch] = useState("");
  const keywords = search.toLowerCase().trim().split(/\s+/);
  const faqSchema = answers?.length
    ? {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: answers.map(({ question, answer }) => ({
          "@type": "Question",
          name: question,
          acceptedAnswer: { "@type": "Answer", text: answer },
        })),
      }
    : null;
  const groups = faqTopics
    .map(([slug, name]) => ({
      slug,
      name,
      answers:
        answers?.filter(
          (answer) =>
            answer.topic === slug &&
            keywords.every((word) =>
              `${answer.question} ${answer.answer}`.toLowerCase().includes(word)
            )
        ) ?? [],
    }))
    .filter((group) => group.answers.length > 0);

  useEffect(() => {
    if (!hash || !answers) return;
    const target = document.getElementById(hash.slice(1));
    if (target instanceof HTMLDetailsElement) {
      target.open = true;
      target.querySelector("summary")?.focus({ preventScroll: true });
    }
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ block: "start" });
    }
  }, [hash, answers]);

  return (
    <HelpLayout active="faq" signedIn={isAuthenticated}>
      {faqSchema && (
        <Helmet>
          <script type="application/ld+json">
            {JSON.stringify(faqSchema).replaceAll("<", "\\u003c")}
          </script>
        </Helmet>
      )}
      <div className="grid gap-y-4 lg:grid-cols-[13rem_minmax(0,42.5rem)] lg:gap-x-8 lg:gap-y-7">
        <label className="relative block lg:col-start-2">
          <span className="sr-only">Search FAQs</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-4 left-4 size-4 text-muted-foreground"
          />
          <Input
            type="search"
            value={search}
            placeholder="Search FAQs"
            className="h-12 bg-card pl-10 text-base md:text-base"
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </label>
        {!search.trim() && groups.length > 0 && (
          <HelpTopicList
            topics={groups.map(({ slug, name }) => [slug, name] as const)}
          />
        )}
        <div className="min-w-0 lg:col-start-2">
          {answers === undefined && (
            <div className="min-h-dvh">
              <LoadingIndicator />
            </div>
          )}
          {answers && groups.length === 0 && (
            <div className="mb-7 space-y-3 pt-4">
              <Search aria-hidden="true" className="size-5 text-primary" />
              <h2 className="font-display text-xl font-semibold">
                {search.trim()
                  ? "No answers found"
                  : "No FAQ items published yet."}
              </h2>
              {search.trim() && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearch("");
                  }}
                >
                  Clear search
                </Button>
              )}
            </div>
          )}
          {groups.map(({ slug, name, answers: items }) => (
            <section
              key={slug}
              id={`topic-${slug}`}
              className="mb-6 scroll-mt-24 border-b border-border"
            >
              <h2 className="pb-2 font-display text-xl font-semibold">
                {name}
              </h2>
              {items.map((item) => (
                <details
                  key={item._id}
                  id={item.slug}
                  className="group scroll-mt-24 border-t border-border"
                >
                  <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 font-semibold hover:text-primary group-open:text-primary [&::-webkit-details-marker]:hidden">
                    {item.question}
                    <ChevronDown
                      aria-hidden="true"
                      className="size-4 shrink-0 group-open:rotate-180"
                    />
                  </summary>
                  <div className="pb-2">
                    <p className="max-w-prose whitespace-pre-wrap text-base">
                      {item.answer}
                    </p>
                    {item.slug === "buyer-fees" && <FeeExample />}
                    {item.slug && (
                      <a
                        href={`#${item.slug}`}
                        className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline"
                      >
                        <Link2 aria-hidden="true" className="size-4" /> Link to
                        this answer
                      </a>
                    )}
                  </div>
                </details>
              ))}
            </section>
          ))}
          <div className="flex items-center justify-between gap-3 rounded-md bg-primary-soft px-4 py-3">
            <h2 className="font-display text-xl font-semibold">Still stuck?</h2>
            <Button asChild size="touch" variant="outline">
              <Link to="/support">Contact us</Link>
            </Button>
          </div>
        </div>
      </div>
    </HelpLayout>
  );
}

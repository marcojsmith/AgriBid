import type { ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { Skeleton } from "@/components/ui/skeleton";
import { formatShortDay } from "@/lib/myBids";

interface CollectionCardProps {
  lotId: Id<"lots">;
  /** The link that reaches us, shown with the card. */
  help: ReactNode;
}

/**
 * The sentence for what we can't show, or null when the card is complete.
 *
 * @param address - The collection address, when known
 * @param phone - The seller's phone, when known
 * @returns What is missing and what to do
 */
function missingText(
  address: string | null,
  phone: string | null
): string | null {
  if (address && phone) return null;
  const what =
    !address && !phone
      ? "the seller's address or phone number"
      : address
        ? "the seller's phone number"
        : "the collection address";
  return `We don't have ${what}. Contact us to arrange collection.`;
}

/**
 * Where and when to collect a paid lot: the collect-by date, the seller's
 * collection address and phone. The server releases them only once an admin
 * has confirmed the payment, so this is mounted for paid lots only. Anything
 * the server can't give is named, with the way to reach us under it.
 *
 * @param props - Component props
 * @param props.lotId - The paid lot
 * @param props.help - The help link
 * @returns The card, a skeleton while loading
 */
export function CollectionCard({ lotId, help }: CollectionCardProps) {
  const details = useQuery(api.lotPayments.getMyCollectionDetails, { lotId });
  if (details === undefined) {
    return (
      <>
        <Skeleton className="h-32 w-full rounded-md" />
        {help}
      </>
    );
  }
  if (details === null) {
    return (
      <div>
        <p className="text-body">
          We can&apos;t show the collection details. Contact us to arrange
          collection.
        </p>
        {help}
      </div>
    );
  }
  const rows: { label: string; value: string; href?: string }[] = [
    { label: "Collect by", value: formatShortDay(details.collectBy) },
    ...(details.collectionAddress
      ? [{ label: "Address", value: details.collectionAddress }]
      : []),
    ...(details.sellerPhone
      ? [
          {
            label: "Seller phone",
            value: details.sellerPhone,
            href: `tel:${details.sellerPhone.replace(/[^\d+]/g, "")}`,
          },
        ]
      : []),
  ];
  const missing = missingText(details.collectionAddress, details.sellerPhone);
  return (
    <section
      aria-label="Collection details"
      className="rounded-md border border-border p-4"
    >
      <h4 className="font-display text-lg font-semibold">Collection details</h4>
      <dl className="mt-2 divide-y divide-border border-t border-border text-body">
        {rows.map((row) => (
          <div key={row.label} className="flex gap-4 py-2">
            <dt className="w-28 shrink-0 text-muted-foreground">{row.label}</dt>
            <dd className="font-medium">
              {row.href ? (
                <a
                  href={row.href}
                  className="inline-flex min-h-11 items-center font-semibold text-primary underline"
                >
                  {row.value}
                </a>
              ) : (
                row.value
              )}
            </dd>
          </div>
        ))}
      </dl>
      {missing ? <p className="mt-2 text-body">{missing}</p> : null}
      {help}
    </section>
  );
}

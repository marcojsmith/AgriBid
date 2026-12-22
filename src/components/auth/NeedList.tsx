import { Check } from "lucide-react";

import { needItems, REVIEW_TIME_TEXT } from "@/lib/registrationCopy";

interface NeedListProps {
  /** The deposit setting; the deposit line shows only when it is on. */
  deposit: { enabled: boolean; amount: number };
  className?: string;
}

/**
 * "What you'll need": the documents, the deposit when it is on, how long the
 * check takes and that progress is saved. Shown on the sign-up page and on the
 * registration start screen.
 *
 * @param props - Component props
 * @param props.deposit - The deposit setting
 * @param props.className - Extra classes merged onto the root element
 * @returns The list
 */
export function NeedList({ deposit, className }: NeedListProps) {
  return (
    <section aria-labelledby="need-list-heading" className={className}>
      <h2 id="need-list-heading" className="mb-2 text-lg font-semibold">
        What you&apos;ll need
      </h2>
      <ul className="m-0 list-none space-y-1.5 p-0 text-base">
        {needItems(deposit).map((item) => (
          <li key={item} className="flex items-start gap-2">
            <Check aria-hidden="true" className="mt-1 size-4 shrink-0" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-muted-foreground">
        We check your documents within {REVIEW_TIME_TEXT}. Your progress is
        saved after each step.
      </p>
    </section>
  );
}

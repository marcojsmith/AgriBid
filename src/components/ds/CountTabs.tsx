import { useRef, type KeyboardEvent } from "react";

import { countPanelId, countTabId } from "@/lib/countTabs";
import { cn } from "@/lib/utils";

/** One tab: its value, label and the count shown with it. */
export interface CountTab<T extends string> {
  value: T;
  label: string;
  /** A number, or text such as "1000+". */
  count: number | string;
}

interface CountTabsProps<T extends string> {
  tabs: readonly CountTab<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Accessible name of the tab list ("My bids"). */
  label: string;
  /** Prefix of the tab and panel ids: `<prefix>-tab-<value>`. */
  idPrefix: string;
  /** Spoken after each count ("lots"). */
  countNoun?: string;
  /** Tint the selected tab `primary-soft` as well as underlining it. */
  filled?: boolean;
  /** Put the count beside the label from `lg` ("All 60"). */
  inlineFromLg?: boolean;
  className?: string;
}

/**
 * Tabs with a count under each label (My bids: Bidding, Won, ...; My
 * listings: All, To do, ...). A proper tablist: the selected tab is the one
 * tab stop, the arrow keys, Home and End move between tabs, and each tab
 * names its panel (give the panel `countPanelId`). 48px tall with a 2px
 * underline on the selected tab.
 *
 * @param props - Component props
 * @param props.tabs - The tabs, in order
 * @param props.value - The selected tab
 * @param props.onChange - Called with the newly selected tab
 * @param props.label - Accessible name of the list
 * @param props.idPrefix - Prefix of the tab and panel ids
 * @param props.countNoun - Spoken after each count
 * @param props.filled - Tint the selected tab
 * @param props.inlineFromLg - Count beside the label from `lg`
 * @param props.className - Extra classes merged onto the list
 * @returns The tab list
 */
export function CountTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  idPrefix,
  countNoun,
  filled = false,
  inlineFromLg = false,
  className,
}: CountTabsProps<T>) {
  const refs = useRef(new Map<T, HTMLButtonElement>());

  const select = (tab: T) => {
    onChange(tab);
    refs.current.get(tab)?.focus();
  };

  const onKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    const last = tabs.length - 1;
    let next: number | null = null;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    if (next === null) return;
    event.preventDefault();
    const tab = tabs.at(next);
    if (tab) select(tab.value);
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      data-slot="count-tabs"
      className={cn(
        "grid auto-cols-fr grid-flow-col border-b border-border",
        inlineFromLg && "lg:auto-cols-max lg:justify-start",
        className
      )}
    >
      {tabs.map((tab, index) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            ref={(el) => {
              if (el) refs.current.set(tab.value, el);
              else refs.current.delete(tab.value);
            }}
            type="button"
            role="tab"
            id={countTabId(idPrefix, tab.value)}
            aria-selected={selected}
            aria-controls={
              selected ? countPanelId(idPrefix, tab.value) : undefined
            }
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              onChange(tab.value);
            }}
            onKeyDown={(event) => {
              onKeyDown(event, index);
            }}
            className={cn(
              "-mb-px flex min-h-12 flex-col items-center justify-center border-b-2 px-1 text-body leading-tight whitespace-nowrap",
              inlineFromLg && "lg:flex-row lg:gap-2 lg:px-10",
              selected
                ? "border-primary font-semibold text-foreground"
                : "border-transparent font-medium text-muted-foreground",
              selected && filled && "bg-primary-soft"
            )}
          >
            {tab.label}
            <span className="num text-meta font-medium">
              {tab.count}
              {countNoun ? <span className="sr-only"> {countNoun}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

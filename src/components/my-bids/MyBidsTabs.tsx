import { CountTabs } from "@/components/ds/CountTabs";
import {
  MY_BIDS_TABS,
  tabCount,
  tabLabel,
  type MyBidsTab,
  type TabCounts,
} from "@/lib/myBids";
import { cn } from "@/lib/utils";

interface MyBidsTabsProps {
  value: MyBidsTab;
  onChange: (tab: MyBidsTab) => void;
  /** The number under each label. */
  counts: TabCounts;
  className?: string;
}

/**
 * The four My bids tabs (Bidding, Won, Lost, Watching) with the count under
 * each label: `CountTabs` with the My bids ids (`my-bids-tab-<tab>`, panel
 * `my-bids-panel-<tab>`), 520px wide at most on desktop.
 *
 * @param props - Component props
 * @param props.value - The selected tab
 * @param props.onChange - Called with the newly selected tab
 * @param props.counts - Counts per tab
 * @param props.className - Extra classes merged onto the list
 * @returns The tab list
 */
export function MyBidsTabs({
  value,
  onChange,
  counts,
  className,
}: MyBidsTabsProps) {
  return (
    <CountTabs
      tabs={MY_BIDS_TABS.map((tab) => ({
        value: tab,
        label: tabLabel(tab),
        count: tabCount(counts, tab),
      }))}
      value={value}
      onChange={onChange}
      label="My bids"
      idPrefix="my-bids"
      countNoun="lots"
      className={cn("lg:max-w-[520px]", className)}
    />
  );
}

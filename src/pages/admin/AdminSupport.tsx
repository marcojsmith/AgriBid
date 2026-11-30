import { useState } from "react";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { SupportTab } from "@/components/admin/SupportTab";
import { TransportQuotesTab } from "@/components/admin/TransportQuotesTab";
import { SegmentedControl } from "@/components/ds/SegmentedControl";

/**
 * Admin Support inbox and the existing transport quote queue.
 * @returns The staff Support page.
 */
export default function AdminSupport() {
  const [view, setView] = useState<"tickets" | "transport">("tickets");
  return (
    <AdminLayout title="Support inbox" compact>
      <SegmentedControl
        ariaLabel="Support view"
        className="mb-4"
        value={view}
        onChange={setView}
        options={[
          { value: "tickets", label: "Tickets" },
          { value: "transport", label: "Transport quotes" },
        ]}
      />
      {view === "tickets" ? <SupportTab /> : <TransportQuotesTab />}
    </AdminLayout>
  );
}

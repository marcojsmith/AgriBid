import { useSearchParams } from "react-router-dom";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { SupportTab } from "@/components/admin/SupportTab";
import { TransportQuotesTab } from "@/components/admin/TransportQuotesTab";
import { SegmentedControl } from "@/components/ds/SegmentedControl";

/**
 * Admin Support inbox and the existing transport quote queue.
 * @returns The staff Support page.
 */
export default function AdminSupport() {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "transport" ? "transport" : "tickets";
  return (
    <AdminLayout title="Support inbox" compact>
      <SegmentedControl
        ariaLabel="Support view"
        className="mb-4"
        value={view}
        onChange={(next) => {
          setParams({ view: next }, { replace: true });
        }}
        options={[
          { value: "tickets", label: "Tickets" },
          { value: "transport", label: "Transport quotes" },
        ]}
      />
      {view === "tickets" ? <SupportTab /> : <TransportQuotesTab />}
    </AdminLayout>
  );
}

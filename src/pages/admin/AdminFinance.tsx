import { useSearchParams } from "react-router-dom";

import { AccountingPanel } from "@/components/admin/accounting/AccountingPanel";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { FinanceTab } from "@/components/admin/FinanceTab";
import { InvoicesPanel } from "@/components/admin/invoices/InvoicesPanel";
import { PayoutsPanel } from "@/components/admin/payouts/PayoutsPanel";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import {
  parseFinanceTab,
  parsePayoutView,
  type FinanceTabValue,
  type PayoutView,
} from "@/lib/payouts";

const TABS = [
  { value: "overview", label: "Overview" },
  { value: "payouts", label: "Payouts" },
  { value: "accounting", label: "Accounting" },
  { value: "invoices", label: "Invoices" },
] as const;

/**
 * Admin → Finance (adminlots-r1): Overview (revenue, fees and recent
 * transactions, `FinanceTab`), Payouts (seller payouts to pay and paid),
 * Accounting (CSV exports and the reconciliation check) and Invoices (VAT tax
 * invoices, ADR 0068).
 * The tab and the payouts view live in the URL (`?tab=payouts&view=paid`) so
 * the menu and other pages can deep-link to them.
 *
 * @returns The page
 */
export default function AdminFinance() {
  const [params, setParams] = useSearchParams();
  const tab = parseFinanceTab(params.get("tab"));
  const view = parsePayoutView(params.get("view"));

  const setTab = (next: FinanceTabValue) => {
    setParams(next === "overview" ? {} : { tab: next });
  };
  const setView = (next: PayoutView) => {
    setParams(
      next === "paid" ? { tab: "payouts", view: next } : { tab: "payouts" }
    );
  };

  return (
    <AdminLayout title="Finance" compact>
      <SegmentedControl
        ariaLabel="Finance section"
        value={tab}
        onChange={setTab}
        options={TABS}
        className="mb-5"
      />
      {tab === "payouts" && <PayoutsPanel view={view} onViewChange={setView} />}
      {tab === "accounting" && <AccountingPanel />}
      {tab === "invoices" && <InvoicesPanel />}
      {tab === "overview" && <FinanceTab />}
    </AdminLayout>
  );
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ConvexProviderWithAuth } from "convex/react";
import { api } from "convex/_generated/api";
import { getFunctionName } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createRoot } from "react-dom/client";

import t6070 from "@/assets/fixtures/nh-t6070.jpg";
import type { PayoutRow } from "@/components/admin/payouts/payoutRow";
import { AdminStatsContext } from "@/hooks/useAdminStats";
import AdminFinance from "@/pages/admin/AdminFinance";

import { fixtureClient, useFixtureAuth, type Answers } from "./fixtureClient";

const DAY = 86_400_000;
const LIST = getFunctionName(api.admin.sellerPayouts.listPayouts);
const SUMMARY = getFunctionName(api.admin.sellerPayouts.getPayoutSummary);
const ISSUES = getFunctionName(api.admin.sellerPayouts.listPayoutIssues);

/** One frame of the adminlots-r1 payout boards. */
interface Frame {
  id: string;
  label: string;
  url: string;
  answers: Answers;
}

/**
 * The two payouts of the mockup: John Deere 1140 confirmed eight days ago
 * (overdue) and Revaro T Rex 915 Loader confirmed two days ago (due in five).
 *
 * @param now - The clock (ms)
 * @returns The rows, pending
 */
function mockupPayouts(now: number): PayoutRow[] {
  const base = {
    auctionTitle: "Tractor & TLB Clearance",
    photo: t6070,
    sellerName: "We Buy Tractors",
    commissionRate: 0.08,
    vatRatePct: 15,
    status: "pending" as const,
  };
  return [
    {
      ...base,
      payoutId: "payout_jd1140" as PayoutRow["payoutId"],
      lotId: "lot_jd1140" as PayoutRow["lotId"],
      lotTitle: "John Deere 1140",
      lotNumber: 1,
      salePrice: 52_000,
      commission: 4160,
      vat: 624,
      payout: 47_216,
      confirmedAt: now - 8 * DAY,
      dueAt: now - DAY,
    },
    {
      ...base,
      payoutId: "payout_revaro" as PayoutRow["payoutId"],
      lotId: "lot_revaro" as PayoutRow["lotId"],
      lotTitle: "Revaro T Rex 915 Loader",
      lotNumber: 2,
      salePrice: 118_000,
      commission: 9440,
      vat: 1416,
      payout: 107_144,
      confirmedAt: now - 2 * DAY,
      dueAt: now + 5 * DAY,
    },
  ];
}

/**
 * Answers for a pending and a paid list, with no confirmed sale missing
 * its payout record.
 *
 * @param pending - Rows still to pay
 * @param paid - Paid rows
 * @returns The answers
 */
function payouts(pending: PayoutRow[], paid: PayoutRow[]): Answers {
  return {
    [LIST]: (args: { status: "pending" | "paid" }) =>
      args.status === "paid" ? paid : pending,
    [SUMMARY]: {
      pending: { count: pending.length, capped: false },
      paid: { count: paid.length, capped: false },
      payoutDays: 7,
    },
    // Every confirmed sale has its payout record.
    [ISSUES]: { issues: [], capped: false },
  };
}

/**
 * The frames, with times relative to `now` so the due pills read as in the
 * mockup.
 *
 * @param now - The clock (ms)
 * @returns The frames
 */
function buildFrames(now: number): Frame[] {
  const [jd, revaro] = mockupPayouts(now);
  const jdPaid: PayoutRow = {
    ...jd,
    status: "paid",
    paidAt: now,
    paidReference: "AB-P1140-0212",
    paidByName: "Marco S.",
  };
  return [
    {
      id: "payouts",
      label: "To pay: overdue first (tap Mark paid for the sheet)",
      url: "/admin/finance?tab=payouts",
      answers: payouts([jd, revaro], []),
    },
    {
      id: "payouts-paid",
      label: "Paid history with transfer date and reference",
      url: "/admin/finance?tab=payouts&view=paid",
      answers: payouts([revaro], [jdPaid]),
    },
    {
      id: "payouts-empty",
      label: "No payouts due",
      url: "/admin/finance?tab=payouts",
      answers: payouts([], []),
    },
  ];
}

/**
 * One frame: the real Finance page inside a fixture client and its own
 * in-memory router, so no frame touches the URL or any backend.
 *
 * @param props - Component props
 * @param props.frame - The frame to render
 * @returns The titled frame
 */
function FrameView({ frame }: { frame: Frame }): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const el = document.createElement("div");
    node.appendChild(el);
    const root = createRoot(el);
    root.render(
      <ConvexProviderWithAuth
        client={fixtureClient(frame.answers)}
        useAuth={useFixtureAuth}
      >
        {/* No stats: the compact Finance header does not show them. */}
        <AdminStatsContext.Provider value={undefined}>
          <MemoryRouter initialEntries={[frame.url]}>
            <Routes>
              <Route path="/admin/finance" element={<AdminFinance />} />
              <Route path="*" element={null} />
            </Routes>
          </MemoryRouter>
        </AdminStatsContext.Provider>
      </ConvexProviderWithAuth>
    );
    return () => {
      setTimeout(() => {
        root.unmount();
        el.remove();
      }, 0);
    };
  }, [frame]);
  return (
    <section
      aria-label={frame.id}
      data-frame={frame.id}
      className="rounded-md border border-border p-4"
    >
      <h3 className="mb-3 text-sm font-semibold text-muted-foreground">
        {frame.id}: {frame.label}
      </h3>
      <div ref={host} />
    </section>
  );
}

/**
 * Admin → Finance → Payouts (adminlots-r1) rendered from fixtures, for the
 * dev-only design-system page: to pay, paid and empty. Tap Mark paid for the
 * sheet; switch the theme on that page for dark; resize for 375 and 1440.
 *
 * @returns The frames
 */
export function DesignSystemPayouts() {
  const [frames] = useState(() => buildFrames(Date.now()));
  return (
    <div className="space-y-6">
      {frames.map((frame) => (
        <FrameView key={frame.id} frame={frame} />
      ))}
    </div>
  );
}

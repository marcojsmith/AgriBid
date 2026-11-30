import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProviderWithAuth } from "convex/react";
import { getFunctionName } from "convex/server";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { api } from "convex/_generated/api";

import { AdminStatsContext } from "@/hooks/useAdminStats";

import AdminSupport from "./admin/AdminSupport";
import { helpFaqs } from "../../convex/lib/helpFaqs";
import FAQ from "./FAQ";
import { ContactForm } from "./Support";
import MyTickets from "./help/MyTickets";
import { HelpLayout } from "./help/HelpLayout";
import { fixtureClient, useFixtureAuth } from "./fixtureClient";

const createdAt = Date.UTC(2026, 10, 26, 7, 12);
const lot = {
  id: "demo-new-holland",
  title: "New Holland T6070",
  lotNumber: 3,
};
const currentTicket = {
  _id: "demo-collection",
  reference: "ABH-104",
  subject: "Collection on Friday",
  topic: "collection",
  status: "open",
  newReply: true,
  lot,
  updatedAt: Date.UTC(2026, 10, 27, 6, 12),
  queuedAt: createdAt,
};
const closedTicket = {
  _id: "demo-refund",
  reference: "ABH-102",
  subject: "Deposit refund",
  topic: "payment",
  status: "resolved",
  newReply: false,
  lot: null,
  updatedAt: Date.UTC(2026, 10, 24, 12, 5),
  queuedAt: Date.UTC(2026, 10, 24, 12, 5),
};
const replies = [
  "Yes. Call the seller to agree a time for Friday. Their number and the collection address are under My bids → Won.",
  "Thanks. The driver needs the entrance for a low-bed truck. Is the photo on the lot the right entrance?",
  "The seller can confirm which entrance to use. Give them the truck length when you call.",
  "We’ve booked for Friday morning. Can my driver collect on my behalf?",
  "Ask the seller what they need from your driver when you confirm the booking.",
];

const adminMessages = [...replies].reverse().map((body, index) => ({
  _id: String(index),
  authorRole: index % 2 === 0 ? "admin" : "customer",
  body,
  createdAt: createdAt + (replies.length - index) * 25 * 60 * 1000,
}));
const helpAnswers = {
  [getFunctionName(api.admin.getSupportStats)]: {
    open: 3,
    resolved: 1,
    total: 4,
  },
  [getFunctionName(api.support.adminQueue)]: ({
    status,
  }: {
    status: string;
  }) =>
    status === "open"
      ? [
          { ...currentTicket, customerName: "Thandi Naidoo" },
          {
            ...currentTicket,
            _id: "demo-proof",
            lot: null,
            subject: "Proof of address",
            customerName: "Pieter Smit",
            topic: "account",
          },
          {
            ...currentTicket,
            _id: "demo-photos",
            lot: null,
            subject: "Photos for my listing",
            customerName: "Nomsa Dlamini",
            topic: "selling",
          },
        ]
      : status === "resolved"
        ? [{ ...closedTicket, customerName: "Thandi Naidoo" }]
        : [],
  [getFunctionName(api.support.adminGetTicket)]: {
    ...currentTicket,
    customerName: "Thandi Naidoo",
    userId: "demo-customer",
    createdAt,
    hasPhoto: false,
    message:
      "My payment has been confirmed. Can I collect the tractor on Friday with a low-bed truck?",
  },
  [getFunctionName(api.support.adminGetReplies)]: ({
    paginationOpts,
  }: {
    paginationOpts: { cursor: string | null };
  }) =>
    paginationOpts.cursor === null
      ? {
          page: adminMessages.slice(0, 2),
          continueCursor: "earlier",
          isDone: false,
        }
      : { page: adminMessages.slice(2), continueCursor: "end", isDone: true },
  [getFunctionName(api.faq.getPublishedFaqs)]: helpFaqs.map((item) => ({
    ...item,
    _id: item.slug,
  })),
  [getFunctionName(api.admin.platformSettings.getPlatformSettings)]: {
    buyerPremiumPct: 12,
  },
  [getFunctionName(api.admin.getVatRate)]: { vatRatePct: 15 },
  [getFunctionName(api.support.getTicketLots)]: [lot],
  [getFunctionName(api.support.getMyTickets)]: ({
    status,
  }: {
    status: string;
  }) =>
    status === "open"
      ? [currentTicket]
      : status === "resolved"
        ? [closedTicket]
        : [],
  [getFunctionName(api.support.getMyTicket)]: ({
    ticketId,
  }: {
    ticketId: string;
  }) =>
    ticketId === currentTicket._id
      ? {
          ...currentTicket,
          createdAt,
          hasPhoto: false,
          message:
            "My payment has been confirmed. Can I collect the tractor on Friday with a low-bed truck?",
        }
      : {
          ...closedTicket,
          createdAt: closedTicket.updatedAt,
          hasPhoto: false,
          message: "Could you confirm my deposit refund?",
        },
  [getFunctionName(api.support.getReplies)]: ({
    ticketId,
  }: {
    ticketId: string;
  }) =>
    ticketId === currentTicket._id
      ? [...replies].reverse().map((body, index) => ({
          _id: String(index),
          authorRole: index % 2 === 0 ? "admin" : "customer",
          body,
          createdAt: createdAt + (replies.length - index) * 25 * 60 * 1000,
        }))
      : [],
};

/**
 * Render the actual Help components without Clerk or a Convex backend.
 * @param props - Component props.
 * @param props.path - The Help route to show initially.
 * @returns The offline Help fixture.
 */
export function HelpFixture({ path = "/faq" }: { path?: string }) {
  return (
    <ConvexProviderWithAuth
      client={fixtureClient(helpAnswers)}
      useAuth={useFixtureAuth}
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/admin/support"
            element={
              <AdminStatsContext.Provider value={null}>
                <div className="flex min-h-13 items-center justify-between border-b border-border px-4 sm:min-h-16 sm:px-7">
                  <div className="flex items-center gap-3">
                    <Link
                      to="/"
                      className="font-display text-2xl font-semibold text-primary"
                    >
                      AgriBid
                    </Link>
                    <span className="border-l border-border pl-3 text-sm text-muted-foreground">
                      Admin
                    </span>
                  </div>
                  <Link
                    to="/"
                    className="hidden text-sm font-semibold hover:underline sm:block"
                  >
                    View marketplace
                  </Link>
                </div>
                <AdminSupport />
              </AdminStatsContext.Provider>
            }
          />
          <Route path="/faq" element={<FAQ />} />
          <Route
            path="/support"
            element={
              <HelpLayout active="contact" signedIn>
                <ContactForm fetchToken={() => Promise.resolve(null)} />
              </HelpLayout>
            }
          />
          <Route path="/support/tickets" element={<MyTickets />} />
          <Route path="/support/tickets/:ticketId" element={<MyTickets />} />
        </Routes>
      </MemoryRouter>
    </ConvexProviderWithAuth>
  );
}

/**
 * Design-system examples for the ticket rows and conversation.
 * @returns The fixture host.
 */
export function DesignSystemHelp() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const mount = document.createElement("div");
    node.appendChild(mount);
    const root = createRoot(mount);
    root.render(<HelpFixture path="/support/tickets/demo-collection" />);
    return () => {
      setTimeout(() => {
        root.unmount();
        mount.remove();
      }, 0);
    };
  }, []);
  return <div ref={host} />;
}

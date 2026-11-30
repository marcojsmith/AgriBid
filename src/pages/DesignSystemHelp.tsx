import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProviderWithAuth } from "convex/react";
import { getFunctionName } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api } from "convex/_generated/api";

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
};
const replies = [
  "Yes. Call the seller to agree a time for Friday. Their number and the collection address are under My bids → Won.",
  "Thanks. The driver needs the entrance for a low-bed truck. Is the photo on the lot the right entrance?",
  "The seller can confirm which entrance to use. Give them the truck length when you call.",
  "We’ve booked for Friday morning. Can my driver collect on my behalf?",
  "Ask the seller what they need from your driver when you confirm the booking.",
];

const helpAnswers = {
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
      ? replies.map((body, index) => ({
          _id: String(index),
          authorRole: index % 2 === 0 ? "admin" : "customer",
          body,
          createdAt: createdAt + (index + 1) * 25 * 60 * 1000,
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

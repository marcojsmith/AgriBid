import { Phone } from "lucide-react";
import { Link } from "react-router-dom";

import { WhatsAppGlyph } from "@/components/ds/WhatsAppButton";
import { useBranding } from "@/hooks/useBranding";
import { paymentPhoneLink, paymentWhatsAppLink } from "@/lib/paymentContact";

const LINK_CLASS =
  "inline-flex min-h-11 items-center gap-2 text-body font-semibold text-primary underline";

/** What the link says and sends, by why the buyer needs us. */
const WORDING = {
  help: {
    whatsapp: "Get help on WhatsApp",
    phone: "Call us for help",
    support: "Contact us for help",
    message: "Help with my won lot",
  },
  moreTime: {
    whatsapp: "Ask for more time on WhatsApp",
    phone: "Call us about more time",
    support: "Contact us about more time",
    message: "I need more time to pay",
  },
} as const;

/**
 * The way to reach us from a won lot: WhatsApp with the payment reference
 * filled in (nothing personal), else our phone number, else the support page.
 *
 * @param props - Component props
 * @param props.reference - The lot's payment reference
 * @param props.purpose - General help, or asking for more time to pay
 * @returns A link that is never dead
 */
export function WonHelp({
  reference,
  purpose = "help",
}: {
  reference: string;
  purpose?: keyof typeof WORDING;
}) {
  const businessInfo = useBranding()?.businessInfo;
  const words = WORDING[purpose];
  const whatsapp = paymentWhatsAppLink(
    businessInfo?.whatsapp,
    `${words.message}, reference ${reference}`
  );
  if (whatsapp) {
    return (
      <a
        href={whatsapp}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK_CLASS}
      >
        <WhatsAppGlyph className="size-5" />
        {words.whatsapp}
      </a>
    );
  }
  const tel = paymentPhoneLink(businessInfo?.telephone);
  if (tel) {
    return (
      <a href={tel} className={LINK_CLASS}>
        <Phone aria-hidden="true" className="size-[18px]" />
        {words.phone}
      </a>
    );
  }
  return (
    <Link to="/support" className={LINK_CLASS}>
      {words.support}
    </Link>
  );
}

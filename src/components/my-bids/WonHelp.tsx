import { Phone } from "lucide-react";
import { Link } from "react-router-dom";

import { WhatsAppGlyph } from "@/components/ds/WhatsAppButton";
import { useBranding } from "@/hooks/useBranding";
import { telLink, whatsappLink } from "@/lib/homeSales";

const LINK_CLASS =
  "inline-flex min-h-11 items-center gap-2 text-body font-semibold text-primary underline";

/**
 * The one way to reach us from a won lot: WhatsApp with the payment reference
 * filled in (nothing personal), else our phone number, else the support page.
 *
 * @param props - Component props
 * @param props.reference - The lot's payment reference
 * @returns A link that is never dead
 */
export function WonHelp({ reference }: { reference: string }) {
  const businessInfo = useBranding()?.businessInfo;
  const waBase = whatsappLink(businessInfo?.whatsapp);
  if (waBase) {
    return (
      <a
        href={`${waBase}?text=${encodeURIComponent(`Help with my won lot, reference ${reference}`)}`}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK_CLASS}
      >
        <WhatsAppGlyph className="size-5" />
        Get help on WhatsApp
      </a>
    );
  }
  const tel = telLink(businessInfo?.telephone);
  if (tel) {
    return (
      <a href={tel} className={LINK_CLASS}>
        <Phone aria-hidden="true" className="size-[18px]" />
        Call us for help
      </a>
    );
  }
  return (
    <Link to="/support" className={LINK_CLASS}>
      Contact us for help
    </Link>
  );
}

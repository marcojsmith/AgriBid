import { Phone } from "lucide-react";

import { WhatsAppButton } from "@/components/ds/WhatsAppButton";
import { useBranding } from "@/hooks/useBranding";
import { telLink, whatsappLink } from "@/lib/homeSales";

/**
 * Phone and WhatsApp at the top of Help, for guests too. The details are the
 * business settings the footer uses; nothing renders when neither is set.
 * While the settings load, an empty row holds its place.
 *
 * @returns The contact row, or null
 */
export function HelpContact() {
  const businessInfo = useBranding()?.businessInfo;
  const telephone = businessInfo?.telephone?.trim() ?? "";
  const tel = telLink(telephone);
  const waHref = whatsappLink(businessInfo?.whatsapp);
  if (businessInfo === undefined) {
    return <div aria-hidden="true" className="mb-4 h-11" />;
  }
  if (!tel && !waHref) return null;

  return (
    <div
      data-testid="help-contact"
      className="mb-4 flex flex-wrap items-center gap-3"
    >
      {tel ? (
        <a
          href={tel}
          className="num inline-flex min-h-11 items-center gap-2 rounded-sm font-medium hover:text-primary"
        >
          <Phone aria-hidden="true" className="size-[18px]" />
          {telephone}
        </a>
      ) : null}
      {waHref ? <WhatsAppButton href={waHref} /> : null}
    </div>
  );
}

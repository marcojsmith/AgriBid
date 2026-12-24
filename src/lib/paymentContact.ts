import { telLink, whatsappLink } from "./homeSales";
import { normalizeSaPhone } from "./phone";

/**
 * @param raw - A South African number or a number with its international prefix
 * @returns A callable international number, or undefined
 */
function paymentContactNumber(raw?: string | null): string | undefined {
  const compact = (raw ?? "").replace(/[\s().-]/g, "");
  return (
    normalizeSaPhone(compact) ??
    (/^\+(?!27)[1-9]\d{7,14}$/.test(compact) ? compact : undefined)
  );
}

/**
 * Builds a WhatsApp link from a usable configured payment contact.
 *
 * @param raw - The business WhatsApp number
 * @param message - Optional message to prefill
 * @returns The link, or undefined when the number is unusable
 */
export function paymentWhatsAppLink(
  raw?: string | null,
  message?: string
): string | undefined {
  const link = whatsappLink(paymentContactNumber(raw));
  return link && message ? `${link}?text=${encodeURIComponent(message)}` : link;
}

/**
 * Builds a telephone link from a usable configured payment contact.
 *
 * @param raw - The business telephone number
 * @returns The link, or undefined when the number is unusable
 */
export function paymentPhoneLink(raw?: string | null): string | undefined {
  return telLink(paymentContactNumber(raw));
}

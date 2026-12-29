/** Business information setting handlers. */

import type { QueryCtx, MutationCtx } from "../../_generated/server";
import { requireAdmin } from "../../lib/auth";
import { logAudit } from "../../admin_utils";

const BUSINESS_KEYS = {
  businessName: "business.name",
  businessDescription: "business.description",
  streetAddress: "business.streetAddress",
  addressLocality: "business.addressLocality",
  addressCountry: "business.addressCountry",
  postalCode: "business.postalCode",
  telephone: "business.telephone",
  email: "business.email",
  website: "business.website",
  logoUrl: "business.logoUrl",
  sameAs: "business.sameAs",
  registrationNo: "business.registrationNo",
  vatNo: "business.vatNo",
  whatsapp: "business.whatsapp",
  legalName: "business.legalName",
} as const;

/**
 * Handler for getBusinessInfo query.
 *
 * @param ctx - Convex Query context
 * @returns Business info object with all fields or nulls
 */
export async function getBusinessInfoHandler(ctx: QueryCtx) {
  const keys = Object.values(BUSINESS_KEYS);
  const settings = await Promise.all(
    keys.map((key) =>
      ctx.db
        .query("settings")
        .withIndex("by_key", (q) => q.eq("key", key))
        .unique()
    )
  );

  const [
    businessNameSetting,
    businessDescriptionSetting,
    streetAddressSetting,
    addressLocalitySetting,
    addressCountrySetting,
    postalCodeSetting,
    telephoneSetting,
    emailSetting,
    websiteSetting,
    logoUrlSetting,
    sameAsSetting,
    registrationNoSetting,
    vatNoSetting,
    whatsappSetting,
    legalNameSetting,
  ] = settings;

  const toText = (
    setting: (typeof settings)[number] | undefined
  ): string | null =>
    setting && typeof setting.value === "string" ? setting.value : null;

  let sameAs: string[] | null = null;
  if (sameAsSetting && typeof sameAsSetting.value === "string") {
    try {
      const parsed: unknown = JSON.parse(sameAsSetting.value);
      if (Array.isArray(parsed)) {
        sameAs = parsed.filter(
          (item): item is string => typeof item === "string"
        );
      } else {
        sameAs = [];
      }
    } catch {
      sameAs = [];
    }
  }

  return {
    businessName: toText(businessNameSetting),
    businessDescription: toText(businessDescriptionSetting),
    streetAddress: toText(streetAddressSetting),
    addressLocality: toText(addressLocalitySetting),
    addressCountry: toText(addressCountrySetting),
    postalCode: toText(postalCodeSetting),
    telephone: toText(telephoneSetting),
    email: toText(emailSetting),
    website: toText(websiteSetting),
    logoUrl: toText(logoUrlSetting),
    sameAs,
    registrationNo: toText(registrationNoSetting),
    vatNo: toText(vatNoSetting),
    whatsapp: toText(whatsappSetting),
    legalName: toText(legalNameSetting),
  };
}

/**
 * Handler for updateBusinessInfo mutation.
 * @param ctx - Convex Mutation context
 * @param args - Business info fields to update
 * @param args.businessName - Organization name
 * @param args.businessDescription - Organization description
 * @param args.streetAddress - Street address
 * @param args.addressLocality - City/locality
 * @param args.addressCountry - Country code
 * @param args.postalCode - Postal code
 * @param args.telephone - Contact phone number
 * @param args.email - Contact email
 * @param args.website - Website URL
 * @param args.logoUrl - Logo URL
 * @param args.sameAs - Social media links array
 * @param args.registrationNo - Company registration number (public footer)
 * @param args.vatNo - Company VAT number (public footer)
 * @param args.whatsapp - WhatsApp contact number (public footer)
 * @param args.legalName - Registered legal name printed on tax invoices
 * @returns Success object
 */
export async function updateBusinessInfoHandler(
  ctx: MutationCtx,
  args: {
    businessName?: string;
    businessDescription?: string;
    streetAddress?: string;
    addressLocality?: string;
    addressCountry?: string;
    postalCode?: string;
    telephone?: string;
    email?: string;
    website?: string;
    logoUrl?: string;
    sameAs?: string[];
    registrationNo?: string;
    vatNo?: string;
    whatsapp?: string;
    legalName?: string;
  }
) {
  await requireAdmin(ctx);

  const updates: { key: string; value: string; description: string }[] = [];

  if (args.businessName !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.businessName,
      value: args.businessName,
      description: "Organization name for SEO structured data",
    });
  }
  if (args.businessDescription !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.businessDescription,
      value: args.businessDescription,
      description: "Organization description for SEO structured data",
    });
  }
  if (args.streetAddress !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.streetAddress,
      value: args.streetAddress,
      description: "Street address for SEO structured data",
    });
  }
  if (args.addressLocality !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.addressLocality,
      value: args.addressLocality,
      description: "City/locality for SEO structured data",
    });
  }
  if (args.addressCountry !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.addressCountry,
      value: args.addressCountry,
      description: "Country code for SEO structured data (e.g. ZA)",
    });
  }
  if (args.postalCode !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.postalCode,
      value: args.postalCode,
      description: "Postal code for SEO structured data",
    });
  }
  if (args.telephone !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.telephone,
      value: args.telephone,
      description: "Contact phone number for SEO structured data",
    });
  }
  if (args.email !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.email,
      value: args.email,
      description: "Contact email for SEO structured data",
    });
  }
  if (args.website !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.website,
      value: args.website,
      description: "Website URL for SEO structured data",
    });
  }
  if (args.logoUrl !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.logoUrl,
      value: args.logoUrl,
      description: "Logo URL for SEO structured data",
    });
  }
  if (args.sameAs !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.sameAs,
      value: JSON.stringify(args.sameAs),
      description: "Social media links as JSON array for SEO structured data",
    });
  }
  if (args.registrationNo !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.registrationNo,
      value: args.registrationNo,
      description: "Company registration number shown in the public footer",
    });
  }
  if (args.vatNo !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.vatNo,
      value: args.vatNo,
      description: "Company VAT number shown in the public footer",
    });
  }
  if (args.whatsapp !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.whatsapp,
      value: args.whatsapp,
      description: "WhatsApp contact number shown in the public footer",
    });
  }

  if (args.legalName !== undefined) {
    updates.push({
      key: BUSINESS_KEYS.legalName,
      value: args.legalName,
      description: "Registered legal name printed on tax invoices",
    });
  }

  if (updates.length === 0) return { success: true };

  for (const update of updates) {
    const existing = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", update.key))
      .unique();

    if (existing) {
      await ctx.db.patch("settings", existing._id, {
        value: update.value,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("settings", {
        key: update.key,
        value: update.value,
        description: update.description,
        updatedAt: Date.now(),
      });
    }
  }

  await logAudit(ctx, {
    action: "UPDATE_SETTING",
    targetId: "business-info",
    targetType: "setting",
    details: `Updated business info: ${updates.map((u) => u.key).join(", ")}`,
  });

  return { success: true };
}

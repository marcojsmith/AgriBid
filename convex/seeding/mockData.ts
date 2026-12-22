import type { SellerType } from "../lib/lotSpecs";
import {
  SELLER_RESPONSE_TIMES,
  type SellerResponseTime,
} from "../lib/provinces";

/**
 * Email of the Clerk-synced mock seller.
 */
export const MOCK_SELLER_EMAIL = "mock-seller@farm.com";

/**
 * Email of the mock admin, promoted when it exists.
 */
export const MOCK_ADMIN_EMAIL = "admin@agribid.com";

/**
 * userId used for the synthetic mock-seller profile recreated by the weekly
 * reset. It is display-only and can never authenticate.
 */
export const MOCK_SELLER_FALLBACK_USER_ID = "mock-seller";

/**
 * Synthetic display-only buyers.
 */
export const MOCK_BUYER_PROFILES = [
  {
    userId: "mock-buyer-1",
    name: "Amelia Mokoena",
    email: "mock-buyer-1@agribid.demo",
    createdDaysAgo: 120,
  },
  {
    userId: "mock-buyer-2",
    name: "Thabo Nkosi",
    email: "mock-buyer-2@agribid.demo",
    createdDaysAgo: 110,
  },
  {
    userId: "mock-buyer-3",
    name: "Sarah Bennett",
    email: "mock-buyer-3@agribid.demo",
    createdDaysAgo: 95,
  },
  {
    userId: "mock-buyer-4",
    name: "Pieter van der Merwe",
    email: "mock-buyer-4@agribid.demo",
    createdDaysAgo: 80,
  },
  {
    userId: "mock-buyer-5",
    name: "Lucy Chen",
    email: "mock-buyer-5@agribid.demo",
    createdDaysAgo: 65,
  },
  {
    userId: "mock-buyer-6",
    name: "David Okafor",
    email: "mock-buyer-6@agribid.demo",
    createdDaysAgo: 50,
  },
];

/**
 * Synthetic display-only sellers.
 */
export const MOCK_EXTRA_SELLER_PROFILES = [
  {
    userId: "mock-seller-2",
    name: "Greenfield Agri Imports",
    email: "mock-seller-2@agribid.demo",
    location: "Bloemfontein, ZA",
    bio: "Importer and reseller of quality pre-owned agricultural equipment.",
    createdDaysAgo: 200,
    sellerType: "dealer",
    vatRegistered: true,
  },
  {
    userId: "mock-seller-3",
    name: "Highveld Machinery Co",
    email: "mock-seller-3@agribid.demo",
    location: "Pretoria, ZA",
    bio: "Family-run machinery dealership serving Highveld farmers since 1994.",
    createdDaysAgo: 150,
    sellerType: "dealer",
    vatRegistered: true,
  },
  {
    // The private (non-VAT) seller of the demo: Malmesbury farmer.
    userId: "mock-seller-4",
    name: "Koos Steyn",
    email: "mock-seller-4@agribid.demo",
    location: "Malmesbury, ZA",
    bio: "Wheat and canola farmer in the Swartland selling surplus machinery.",
    createdDaysAgo: 90,
    sellerType: "private_farmer",
    vatRegistered: false,
  },
] satisfies {
  userId: string;
  name: string;
  email: string;
  location: string;
  bio: string;
  createdDaysAgo: number;
  sellerType: SellerType;
  vatRegistered: boolean;
}[];

/**
 * Seller type and VAT status for the Clerk-synced mock seller (a VAT-registered
 * farming business). Applied only while the real profile has none, so an
 * admin- or seller-set value is never overwritten.
 */
export const MOCK_PRIMARY_SELLER_VAT: {
  sellerType: SellerType;
  vatRegistered: boolean;
} = { sellerType: "farming_business", vatRegistered: true };

/** Response times cycled across seeded sellers so every copy variant shows. */
export const MOCK_SELLER_RESPONSE_TIMES: readonly SellerResponseTime[] =
  SELLER_RESPONSE_TIMES;
